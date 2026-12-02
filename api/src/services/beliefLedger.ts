import { ATTENTION_THRESHOLDS } from '../domain/attention';
import { getRelate, RelateService } from '../lib/relate';
import type { EvaluatedDevelopment } from './relevance';
import { resolveFounderByUserId } from './realityGraph';
import { ensureUserSynced } from './graphSync';
import { DEVELOPMENT_INDEX } from './graphRetrieval';

/**
 * The belief ledger: for each assumption in a plan, the evidence that tested it, with echoes collapsed.
 *
 * News repeats itself. Five outlets covering one proposal are one event, not five pieces of evidence, and counting
 * them five times makes a plan look more threatened (or safer) than it is. Echoes are found in the graph: developments
 * whose embeddings are near-identical (Relate's vector index) are merged by single-link clustering, and an assumption's
 * verdict is counted over independent events, each weighted by its distinct outlets, not over articles.
 */

// shortcut: 0.94 is calibrated on one real cluster (5 articles on one proposal sit at 0.95 to 1.00; the nearest unrelated pair was 0.92). Re-measure on more labelled real articles before trusting it elsewhere.
export const ECHO_THRESHOLD = 0.94;
const NEIGHBOURS = 12;

export type Verdict = 'under_pressure' | 'holding' | 'mixed' | 'untested' | 'insufficient';

export interface Outlet { publisher: string; url: string }
export interface Member { id: string; headline: string; publishedAt: string; outlets: Outlet[] }
export interface TestRow { assumptionId: string; developmentId: string; effect: string; confidence: number; reason: string }
export interface LedgerInput {
  assumptions: Array<{ id: string; statement: string; status: string; ambitionId?: string; ambition?: string }>;
  tests: TestRow[];
  members: Map<string, Member>;
  pairs: Array<[string, string, number]>;
  threshold?: number;
  /** YYYY-MM-DD, inclusive: only reports published by this day are known, echoes and outlets included. */
  asOf?: string;
}

export interface LedgerEvent {
  /** Graph id of the most confident article, so an action can cite it. */
  developmentId: string;
  headline: string;
  firstReported: string;
  effect: string;
  confidence: number;
  reason: string;
  /** Articles in the graph that report this same event, whether or not the judge scored each. */
  articles: number;
  outlets: Outlet[];
  /** Tested articles of this event disagreed about its effect; the most confident one is shown. */
  disputed: boolean;
}
export interface LedgerAssumption {
  id: string;
  statement: string;
  status: string;
  ambitionId: string;
  ambition: string;
  verdict: Verdict;
  headline: string;
  /** How the verdict moved as independent events arrived, oldest first; only changes are listed. */
  history: Array<{ date: string; verdict: Verdict; because: string }>;
  /** Scored articles, before echoes are merged. */
  signals: number;
  /** Independent events after merging echoes. */
  events: LedgerEvent[];
  /** developmentIds of a 1-minimal set of events that gives this same verdict: delete any one and the verdict changes. */
  witness: string[];
}

/** Single-link clustering over similarity pairs. Returns id -> representative id (the smallest id of its group). */
export function echoGroups(ids: string[], pairs: Array<[string, string, number]>, threshold = ECHO_THRESHOLD): Map<string, string> {
  const parent = new Map(ids.map((i) => [i, i]));
  const find = (x: string): string => { let r = x; while (parent.get(r) !== r) r = parent.get(r)!; parent.set(x, r); return r; };
  for (const [a, b, s] of pairs) {
    if (s < threshold || !parent.has(a) || !parent.has(b)) continue;
    const [ra, rb] = [find(a), find(b)];
    if (ra !== rb) parent.set(ra < rb ? rb : ra, ra < rb ? ra : rb);
  }
  return new Map(ids.map((i) => [i, find(i)]));
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

/** An event counts once per independent outlet that reported it: a proposal four outlets cover outweighs a one-outlet op-ed. */
const weight = (events: LedgerEvent[], effect: string) => events.filter((e) => e.effect === effect).reduce((n, e) => n + Math.max(1, e.outlets.length), 0);

/** Outlet-weighted support needed, with no challenge against it, before an assumption counts as holding. */
export const MIN_SUPPORT_WEIGHT = 2;

export function verdictOf(events: LedgerEvent[]): Verdict {
  const c = weight(events, 'challenges');
  const s = weight(events, 'supports');
  if (c === 0 && s === 0) return 'untested';
  // One outlet saying "fine" is not confirmation, so never "holding" by default. A lone challenge still raises the flag: ignoring a warning costs more than checking it.
  if (c === 0 && s < MIN_SUPPORT_WEIGHT) return 'insufficient';
  return c > s ? 'under_pressure' : s > c ? 'holding' : 'mixed';
}

function headlineOf(verdict: Verdict, events: LedgerEvent[], signals: number): string {
  if (verdict === 'untested') return 'Nothing in the news has tested this yet.';
  if (verdict === 'insufficient') return 'One outlet reports in support so far. That is not enough to call this holding.';
  const c = events.filter((e) => e.effect === 'challenges').length;
  const s = events.filter((e) => e.effect === 'supports').length;
  const said = `${plural(signals, 'article')} counted as ${plural(events.length, 'independent event')}, weighted by how many outlets reported each`;
  if (verdict === 'under_pressure') return `${plural(c, 'event')} challenge this${s ? `, ${s} support it` : ''} (${said}).`;
  if (verdict === 'holding') return `${plural(s, 'event')} support this${c ? `, ${c} challenge it` : ''} (${said}).`;
  return `Evidence is split: ${c} challenge, ${s} support (${said}).`;
}

/**
 * Witness: a 1-minimal subset of events with the same verdict. Greedy: drop the lightest event whose removal keeps the verdict, until none can go.
 * Minimal, not minimum: a smaller set may exist, but every event kept is needed given the others.
 */
export function witnessOf(events: LedgerEvent[]): string[] {
  const target = verdictOf(events);
  let kept = [...events];
  const lightFirst = [...events].sort((x, y) => weight([x], x.effect) - weight([y], y.effect) || x.confidence - y.confidence || x.developmentId.localeCompare(y.developmentId));
  for (let dropped = true; dropped;) {
    dropped = false;
    for (const e of lightFirst) {
      if (!kept.includes(e)) continue;
      const rest = kept.filter((k) => k !== e);
      if (verdictOf(rest) === target) { kept = rest; dropped = true; }
    }
  }
  return events.filter((e) => kept.includes(e)).map((e) => e.developmentId);
}

const day = (iso: string) => iso.slice(0, 10);

/** Pure: builds the ledger, as of `input.asOf` when given, from rows already read out of the graph. */
export function buildLedger(input: LedgerInput): LedgerAssumption[] {
  const base = build(input);
  // True as-of replay: rebuild the ledger as it stood on each day an event was first reported (so later echoes never change an earlier step).
  const days = [...new Set(base.flatMap((a) => a.events.map((e) => day(e.firstReported))))].sort();
  const verdictsByDay = new Map(days.map((d) => [d, new Map(build({ ...input, asOf: d }).map((a) => [a.id, a.verdict]))]));
  return base.map((a) => {
    const history: LedgerAssumption['history'] = [];
    for (const d of days) {
      const e = a.events.find((x) => day(x.firstReported) === d);
      const v = verdictsByDay.get(d)!.get(a.id)!;
      if (e && v !== history[history.length - 1]?.verdict) history.push({ date: e.firstReported, verdict: v, because: e.headline });
    }
    return { ...a, history };
  });
}

function build(input: LedgerInput): LedgerAssumption[] {
  const known = [...input.members.values()].filter((m) => !input.asOf || (m.publishedAt && day(m.publishedAt) <= input.asOf));
  const members = new Map(known.map((m) => [m.id, m]));
  const groupOf = echoGroups([...members.keys()], input.pairs, input.threshold);
  const byGroup = new Map<string, Member[]>();
  for (const m of members.values()) byGroup.set(groupOf.get(m.id)!, [...(byGroup.get(groupOf.get(m.id)!) ?? []), m]);

  return input.assumptions.map((a) => {
    const tests = input.tests.filter((t) => t.assumptionId === a.id && members.has(t.developmentId));
    const perGroup = new Map<string, TestRow[]>();
    for (const t of tests) { const g = groupOf.get(t.developmentId)!; perGroup.set(g, [...(perGroup.get(g) ?? []), t]); }

    const events: LedgerEvent[] = [...perGroup.entries()].map(([g, rows]) => {
      const group = byGroup.get(g) ?? [];
      const best = [...rows].sort((x, y) => y.confidence - x.confidence)[0];
      const outlets = new Map<string, Outlet>();
      for (const m of group) for (const o of m.outlets) if (!outlets.has(o.publisher)) outlets.set(o.publisher, o);
      const first = [...group].sort((x, y) => x.publishedAt.localeCompare(y.publishedAt))[0];
      return {
        developmentId: best.developmentId,
        headline: members.get(best.developmentId)!.headline,
        firstReported: first.publishedAt,
        effect: best.effect,
        confidence: best.confidence,
        reason: best.reason,
        articles: group.length,
        outlets: [...outlets.values()],
        disputed: new Set(rows.map((r) => r.effect)).size > 1,
      };
    }).sort((x, y) => y.firstReported.localeCompare(x.firstReported));

    const verdict = verdictOf(events);
    return { id: a.id, statement: a.statement, status: a.status, ambitionId: a.ambitionId ?? '', ambition: a.ambition ?? '', verdict, headline: headlineOf(verdict, events, tests.length), history: [], signals: tests.length, events, witness: witnessOf(events) };
  });
}

/** Reads the founder's assumptions, tests, echoes and sources from Relate, then builds the ledger. */
export function readLedger(founderId: string, relate: RelateService = getRelate(), asOf?: string): LedgerAssumption[] {
  const assumptions = relate.query<{ id: string; statement: string; status: string; ambitionId: string; ambition: string }>(
    `MATCH (:Founder {id: $fid})-[:PURSUES]->(a:Ambition)-[:DEPENDS_ON]->(s:Assumption)
     RETURN s.id AS id, s.statement AS statement, s.status AS status, a.id AS ambitionId, a.title AS ambition ORDER BY id`, { fid: founderId });
  const tests = relate.query<TestRow & { e: unknown }>(
    `MATCH (:Founder {id: $fid})-[:PURSUES]->(:Ambition)-[:DEPENDS_ON]->(s:Assumption)<-[t:TESTS]-(d:Development)
     RETURN s.id AS assumptionId, d.id AS developmentId, t.effect AS effect, t.confidence AS confidence, t.reason AS reason`, { fid: founderId })
    .map((t) => ({ ...t, confidence: Number(t.confidence) }));

  const members = new Map<string, Member>();
  const pairs: Array<[string, string, number]> = [];
  const note = (id: string, headline: string, publishedAt: string) => { if (!members.has(id)) members.set(id, { id, headline, publishedAt, outlets: [] }); };
  for (const id of new Set(tests.map((t) => t.developmentId))) {
    const self = relate.query<{ h: string; at: string; e: unknown }>('MATCH (d:Development {id: $id}) RETURN d.headline AS h, d.publishedAt AS at, d.embedding AS e', { id })[0];
    if (!self) continue;
    note(id, self.h, self.at);
    if (!self.e) continue; // no vector: it can only be its own event
    const near = relate.query<{ id: string; h: string; at: string; score: number }>(
      `CALL db.index.vector.queryNodes('${DEVELOPMENT_INDEX}', ${NEIGHBOURS}, $v) YIELD node, score
       WHERE node.id <> $id AND score >= ${ECHO_THRESHOLD}
       RETURN node.id AS id, node.headline AS h, node.publishedAt AS at, score`, { v: self.e as never, id });
    for (const n of near) { note(n.id, n.h, n.at); pairs.push([id, n.id, Number(n.score)]); }
  }
  for (const m of members.values()) {
    m.outlets = relate.query<Outlet>('MATCH (:Development {id: $id})-[:CITED_BY]->(s:Source) RETURN s.publisher AS publisher, s.url AS url', { id: m.id });
  }
  return buildLedger({ assumptions, tests, members, pairs, asOf });
}

// Ledger dates are full timestamps; threads are counted in whole days.
const spanDays = (from: string, to: string) => Math.round((Date.parse(day(to)) - Date.parse(day(from))) / 86_400_000);

// A thread needs at least this many earlier reports on other days, the first at least this many days earlier. One earlier report is a coincidence, not a thread.
export const THREAD_MIN_PRIOR = 3;
export const THREAD_MIN_SPAN_DAYS = 14;

/** Days of earlier independent reports that point the same way, oldest first. */
function priorDays(events: LedgerEvent[], effect: string, reportDate: string): string[] {
  return events.filter((e) => e.effect === effect && day(e.firstReported) < day(reportDate)).map((e) => day(e.firstReported)).sort();
}

/**
 * One sentence that connects a new report to the earlier ones on the same assumption: the day-1, day-30, day-90 thread.
 * Only earlier days count, so a same-day echo is never counted as history. Null unless there is a real thread.
 */
export function threadNote(events: LedgerEvent[], effect: string, reportDate: string): string | null {
  if (effect !== 'challenges' && effect !== 'supports') return null;
  const dates = priorDays(events, effect, reportDate);
  if (dates.length < THREAD_MIN_PRIOR || spanDays(dates[0], reportDate) < THREAD_MIN_SPAN_DAYS) return null;
  const direction = effect === 'challenges' ? 'against' : 'in favour of';
  return `Part of a pattern: ${dates.length} earlier independent reports ${direction} this assumption, the first ${spanDays(dates[0], reportDate)} days ago (${dates[0]}).`;
}


/** True when Relate's evidence thread shows the assumption already challenged on earlier days, over a long enough stretch. */
export function threadPromotes(events: LedgerEvent[], reportDate: string): boolean {
  const dates = priorDays(events, 'challenges', reportDate);
  return dates.length >= THREAD_MIN_PRIOR && spanDays(dates[0], reportDate) >= THREAD_MIN_SPAN_DAYS;
}

/**
 * Relate decides attention for a recurring signal. The model judges each report alone, so a report that is only indirectly or weakly tied to an
 * assumption is left out. When the graph shows the same assumption already challenged over weeks, that report is the next link in a thread and is
 * shown as "worth knowing". Never promotes a story the person asked to stop seeing, and never records a signal, so belief state is not inflated.
 */
export function promoteByThread(
  items: EvaluatedDevelopment[],
  ledger: LedgerAssumption[],
  dateOf: (developmentId: string) => string | undefined,
): { items: EvaluatedDevelopment[]; promoted: string[] } {
  const promoted: string[] = [];
  const out = items.map((e) => {
    const weak = e.weakChallenge;
    const d = e.decision;
    if (!weak || d.suppressed || (d.show && d.attention !== 'fyi')) return e;
    const a = ledger.find((l) => l.id === `assm_${weak.assumptionId}`);
    const date = dateOf(e.developmentId);
    if (!a || !date || !threadPromotes(a.events, date)) return e;
    promoted.push(e.developmentId);
    return {
      ...e,
      ambitionTitle: e.ambitionTitle ?? a.ambition,
      decision: {
        ...d,
        show: true,
        basis: 'ambition' as const,
        attention: 'know' as const,
        personalRelevance: Math.max(d.personalRelevance, ATTENTION_THRESHOLDS.knowScore),
        ambitionId: d.ambitionId ?? a.ambitionId.replace(/^amb_/, ''),
        whyItMatters: d.whyItMatters ?? weak.reason,
        assumption: { assumptionId: weak.assumptionId, effect: 'challenges' as const, reason: weak.reason },
      },
    };
  });
  return { items: out, promoted };
}

export async function getBeliefLedger(userId: string, force = false): Promise<LedgerAssumption[] | null> {
  await ensureUserSynced(userId, force);
  const founder = resolveFounderByUserId(userId);
  if (!founder) return null;
  return readLedger(founder.id);
}

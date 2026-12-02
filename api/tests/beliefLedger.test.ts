process.env.NODE_ENV = 'test';
process.env.AUTH_SECRET = 'a'.repeat(32);
process.env.GEMINI_API_KEY = 'test-gemini-key';
process.env.SUPABASE_URL = 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';

import { describe, expect, it } from 'vitest';
import { buildLedger, echoGroups, promoteByThread, threadNote, verdictOf, witnessOf, type LedgerEvent, type Member } from '../src/services/beliefLedger';

const m = (id: string, publishedAt: string, publisher: string): Member => ({ id, headline: `headline ${id}`, publishedAt, outlets: [{ publisher, url: `https://${publisher}/${id}` }] });
const A = [{ id: 'a1', statement: 'Net metering continues', status: 'holding' }, { id: 'a2', statement: 'Modules stay cheap', status: 'holding' }];

describe('echoGroups', () => {
  it('merges chains (single link) and keeps unrelated items apart', () => {
    const g = echoGroups(['a', 'b', 'c', 'd'], [['a', 'b', 0.97], ['b', 'c', 0.95], ['c', 'd', 0.9]]);
    expect(g.get('a')).toBe(g.get('c'));
    expect(g.get('d')).toBe('d');
  });
  it('ignores pairs naming unknown ids', () => {
    expect(echoGroups(['a'], [['a', 'zzz', 0.99]]).get('a')).toBe('a');
  });
});

describe('buildLedger', () => {
  const members = new Map([m('d1', '2026-11-20', 'toi'), m('d2', '2026-11-21', 'hindu'), m('d3', '2026-11-22', 'toi'), { ...m('d4', '2026-11-23', 'mint'), outlets: [{ publisher: 'mint', url: 'u1' }, { publisher: 'ndtv', url: 'u2' }] }].map((x) => [x.id, x]));
  const tests = [
    { assumptionId: 'a1', developmentId: 'd1', effect: 'challenges', confidence: 0.8, reason: 'r1' },
    { assumptionId: 'a1', developmentId: 'd2', effect: 'challenges', confidence: 0.9, reason: 'r2' },
    { assumptionId: 'a1', developmentId: 'd4', effect: 'supports', confidence: 0.7, reason: 'r4' },
  ];
  const pairs: Array<[string, string, number]> = [['d1', 'd2', 0.98], ['d1', 'd3', 0.96]];

  it('counts echoes once, includes unscored echoes and outlets, dedupes outlets', () => {
    const [a1] = buildLedger({ assumptions: A, tests, members, pairs });
    expect(a1.signals).toBe(3);
    expect(a1.events).toHaveLength(2);
    const echoed = a1.events.find((e) => e.effect === 'challenges')!;
    expect(echoed.articles).toBe(3); // d1, d2 and the unscored d3
    expect(echoed.outlets.map((o) => o.publisher).sort()).toEqual(['hindu', 'toi']);
    expect(echoed.reason).toBe('r2'); // most confident member
    expect(echoed.firstReported).toBe('2026-11-20');
    expect(a1.verdict).toBe('mixed'); // 1 challenging event vs 1 supporting event, not 2 vs 1
  });
  it('without echo merging the same data shows three events, not two', () => {
    const [a1] = buildLedger({ assumptions: A, tests, members, pairs: [] });
    expect(a1.events).toHaveLength(3);
  });
  it('records when the verdict changed', () => {
    const [a1] = buildLedger({ assumptions: A, tests, members, pairs });
    expect(a1.history.map((h) => [h.date, h.verdict])).toEqual([['2026-11-20', 'under_pressure'], ['2026-11-23', 'mixed']]);
  });
  it('flags a disputed event and reports untested assumptions', () => {
    const t = [{ assumptionId: 'a1', developmentId: 'd1', effect: 'challenges', confidence: 0.6, reason: 'x' }, { assumptionId: 'a1', developmentId: 'd2', effect: 'supports', confidence: 0.9, reason: 'y' }];
    const [a1, a2] = buildLedger({ assumptions: A, tests: t, members, pairs });
    expect(a1.events[0].disputed).toBe(true);
    expect(a1.events[0].effect).toBe('supports');
    expect(a2.verdict).toBe('untested');
    expect(a2.headline).toMatch(/Nothing in the news/);
  });
});

describe('threadNote (the day-1, day-30, day-90 thread on one assumption)', () => {
  const e = (firstReported: string, effect = 'challenges') => ({ developmentId: `dev_${firstReported}`, headline: 'h', firstReported, effect, confidence: 0.9, reason: 'r', articles: 1, outlets: [], disputed: false });

  it('connects a new challenge to the earlier ones, counting only earlier days', () => {
    const note = threadNote([e('2026-09-01'), e('2026-10-01'), e('2026-10-15'), e('2026-11-29')], 'challenges', '2026-11-29');
    expect(note).toBe('Part of a pattern: 3 earlier independent reports against this assumption, the first 89 days ago (2026-09-01).');
  });

  it('reads the full timestamps the ledger really holds, not just dates', () => {
    const note = threadNote([e('2026-10-01T08:46:00+00:00'), e('2026-10-20T11:00:00+00:00'), e('2026-11-02T11:00:00+00:00'), e('2026-11-29T05:00:00+00:00')], 'challenges', '2026-11-29T09:00:00+00:00');
    expect(note).toBe('Part of a pattern: 3 earlier independent reports against this assumption, the first 59 days ago (2026-10-01).');
  });

  it('needs a real thread: three earlier reports, two weeks apart or more', () => {
    expect(threadNote([e('2026-11-28', 'supports')], 'supports', '2026-11-29')).toBeNull();
    expect(threadNote([e('2026-11-25'), e('2026-11-26'), e('2026-11-27')], 'challenges', '2026-11-29')).toBeNull();
    expect(threadNote([e('2026-09-01'), e('2026-10-01')], 'challenges', '2026-11-29')).toBeNull();
  });

  it('says nothing for a same-day echo, the opposite direction or other effects', () => {
    expect(threadNote([e('2026-10-01'), e('2026-10-10'), e('2026-10-20'), e('2026-11-29')], 'challenges', '2026-11-29')).toContain('3 earlier');
    expect(threadNote([e('2026-09-01', 'supports'), e('2026-10-01', 'supports'), e('2026-10-10', 'supports')], 'challenges', '2026-11-29')).toBeNull();
    expect(threadNote([e('2026-09-01', 'opportunity'), e('2026-10-01', 'opportunity'), e('2026-10-10', 'opportunity')], 'opportunity', '2026-11-29')).toBeNull();
    expect(threadNote([], 'supports', '2026-11-29')).toBeNull();
  });
});

describe('promoteByThread (Relate decides attention for a recurring signal)', () => {
  const ev = (firstReported: string, effect = 'challenges') => ({ developmentId: `dev_${firstReported}`, headline: 'h', firstReported, effect, confidence: 0.9, reason: 'r', articles: 1, outlets: [], disputed: false });
  const ledger = (events: ReturnType<typeof ev>[]) => [{ id: 'assm_a1', statement: 'Net metering continues', status: 'holding', ambitionId: 'amb_m1', ambition: 'Solar', verdict: 'holding' as const, headline: 'h', history: [], signals: events.length, events, witness: [] }];
  const weak = (over: Record<string, unknown> = {}) => ({
    developmentId: 'dev_new', storyId: 's', ambitionTitle: null, weakChallenge: { assumptionId: 'a1', reason: 'It hints at charges for rooftop users.' },
    decision: { show: false, suppressed: false, suppressedReason: null, suppressedMemoryId: null, basis: null, personalRelevance: 0.3, factors: [], ambitionId: null, whyItMatters: null, couldChange: null, attention: null, assumption: null, needsAmbitionAssessment: false, ...over },
  }) as never;
  const date = () => '2026-11-29';

  it('shows a weak challenge as worth knowing when the assumption was already challenged over weeks', () => {
    const { items, promoted } = promoteByThread([weak()], ledger([ev('2026-10-01'), ev('2026-10-20'), ev('2026-11-10')]), date);
    expect(promoted).toEqual(['dev_new']);
    expect(items[0].decision).toMatchObject({ show: true, attention: 'know', basis: 'ambition', ambitionId: 'm1', assumption: { assumptionId: 'a1', effect: 'challenges' } });
    expect(items[0].ambitionTitle).toBe('Solar');
  });

  it('does nothing without a long enough thread: one earlier report, or two within two weeks', () => {
    expect(promoteByThread([weak()], ledger([ev('2026-10-01')]), date).promoted).toEqual([]);
    expect(promoteByThread([weak()], ledger([ev('2026-11-20'), ev('2026-11-25')]), date).promoted).toEqual([]);
  });

  it('ignores earlier reports that supported the assumption or fall on the same day, and reads full timestamps', () => {
    expect(promoteByThread([weak()], ledger([ev('2026-10-01', 'supports'), ev('2026-10-05', 'supports'), ev('2026-11-29')]), date).promoted).toEqual([]);
    expect(promoteByThread([weak()], ledger([ev('2026-10-01T08:46:00+00:00'), ev('2026-10-20T09:00:00+00:00'), ev('2026-11-10T09:00:00+00:00')]), date).promoted).toEqual(['dev_new']);
  });

  it('never promotes a story the person asked to stop seeing, or one that is already flagged', () => {
    const thread = ledger([ev('2026-10-01'), ev('2026-10-20'), ev('2026-11-10')]);
    expect(promoteByThread([weak({ suppressed: true })], thread, date).promoted).toEqual([]);
    expect(promoteByThread([weak({ show: true, attention: 'act' })], thread, date).promoted).toEqual([]);
  });

  it('leaves an item with no weak challenge alone', () => {
    const plain = { ...(weak() as object), weakChallenge: null } as never;
    expect(promoteByThread([plain], ledger([ev('2026-10-01'), ev('2026-10-20'), ev('2026-11-10')]), date).promoted).toEqual([]);
  });
});

describe('witnessOf (a minimal set of reports that decides the verdict)', () => {
  const effects = ['challenges', 'supports', 'opportunity'];
  const generate = (seed: number): LedgerEvent[] => {
    let x = seed;
    const next = (n: number) => { x = (x * 1103515245 + 12345) % 2147483648; return x % n; };
    return Array.from({ length: next(9) }, (_, i) => ({
      developmentId: `d${i}`, headline: 'h', firstReported: '2026-11-01', effect: effects[next(3)], confidence: next(100) / 100, reason: 'r', articles: 1,
      outlets: Array.from({ length: next(4) }, (_, k) => ({ publisher: `p${k}`, url: `u${k}` })), disputed: false,
    }));
  };

  it('keeps the verdict and is 1-minimal over 300 generated event sets', () => {
    for (let seed = 1; seed <= 300; seed++) {
      const events = generate(seed);
      const w = witnessOf(events);
      const kept = events.filter((e) => w.includes(e.developmentId));
      expect(verdictOf(kept)).toBe(verdictOf(events));
      for (const e of kept) expect(verdictOf(kept.filter((k) => k !== e))).not.toBe(verdictOf(events));
    }
  });
  it('is empty for no events and for untested ones, and deterministic', () => {
    expect(witnessOf([])).toEqual([]);
    const only = generate(7).map((e) => ({ ...e, effect: 'opportunity' }));
    expect(witnessOf(only)).toEqual([]);
    expect(witnessOf(generate(42))).toEqual(witnessOf(generate(42)));
  });
  it('is filled in by buildLedger', () => {
    const ms = new Map([m('a', '2026-11-01', 'x'), m('b', '2026-11-02', 'y'), m('c', '2026-11-03', 'z')].map((v) => [v.id, v]));
    const t = ['a', 'b', 'c'].map((developmentId) => ({ assumptionId: 'a1', developmentId, effect: 'challenges', confidence: 0.8, reason: 'r' }));
    const [a1] = buildLedger({ assumptions: A, tests: t, members: ms, pairs: [] });
    expect(a1.verdict).toBe('under_pressure');
    expect(a1.witness).toHaveLength(1); // one challenge and nothing else already decides it
  });
});

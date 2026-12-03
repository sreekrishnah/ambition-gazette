process.env.NODE_ENV = 'test';
process.env.AUTH_SECRET = 'a'.repeat(32);
process.env.GEMINI_API_KEY = 'test-gemini-key';
process.env.SUPABASE_URL = 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// A recording stand-in for the Supabase query builder: every call returns the builder, awaiting it yields `rows`.
const calls: Array<{ table: string; op: string; args: unknown[] }> = [];
vi.mock('../src/lib/supabase', () => {
  const builder = (table: string): unknown => new Proxy({}, {
    get: (_t, op: string) => {
      if (op === 'then') return (res: (v: unknown) => void) => res({ data: [], error: null });
      return (...args: unknown[]) => { calls.push({ table, op, args }); return builder(table); };
    },
  });
  return {
    supabase: { from: (t: string) => builder(t) },
    unwrap: (_l: string, r: { data: unknown }) => r.data,
    unwrapMaybe: (_l: string, r: { data: unknown }) => r.data,
    unwrapVoid: () => undefined,
  };
});

import { adviseFor, ambitionStage, evidenceKey, newEvidenceSince, outcomesFor, repeatedOutcome, useSuggestionStore } from '../src/services/actionLoop';
import { outcomesPromptSection } from '../src/ai/tasks';
import type { SuggestionStore } from '../src/services/suggestionStore';
import { rollOverDailyFollowUps } from '../src/services/commitmentMaintenance';
import { closeRelate, initRelate, RelateService } from '../src/lib/relate';
import { writeAction } from '../src/services/actionNodes';
import { ensureGraphSchema } from '../src/services/graphRetrieval';
import type { LedgerAssumption, LedgerEvent } from '../src/services/beliefLedger';

const ev = (over: Partial<LedgerEvent> = {}): LedgerEvent => ({ developmentId: 'dev_11111111-1111-1111-1111-111111111111', headline: 'Govt proposes net metering charges', firstReported: '2026-11-24', effect: 'challenges', confidence: 0.9, reason: 'Charges would cut resale income.', articles: 5, outlets: [{ publisher: 'a', url: 'u' }, { publisher: 'b', url: 'v' }], disputed: false, ...over });
const asm = (verdict: LedgerAssumption['verdict'], events: LedgerEvent[] = []): LedgerAssumption => ({ id: 'assm_x', statement: 'Net metering continues', status: 'holding', ambitionId: 'amb_y', ambition: 'Solar', verdict, headline: 'h', history: [], signals: events.length, events, witness: [] });

// The real store is the Relate graph; these tests must not open it.
useSuggestionStore((() => { const m = new Map<string, unknown>(); return { get: (k) => m.get(k), put: (k, _a, s) => { m.set(k, s); } } as SuggestionStore; })());

const CTX = { title: 'Solar', description: null, horizon: '1-3 years', geography: 'India' };
const advice = { needs_action: true, title: 'Ask two installers how net-metering charges change your pricing', why_now: 'Four outlets report a proposed charge.', first_step: 'Email two installers today.', expected_outcome: 'Know if your margin survives.', priority: 'high' as const, due_in_days: 5 };

describe('adviseFor (model analysis, only when action is needed)', () => {
  it('asks the model once for a pressured assumption, cites the strongest challenge, and caches per evidence state', async () => {
    const advisor = vi.fn().mockResolvedValue(advice);
    const a = asm('under_pressure', [ev({ outlets: [{ publisher: 'a', url: 'u' }], headline: 'weak' }), ev()]);
    const s = (await adviseFor(a, CTX, advisor))!;
    expect(s.title).toBe(advice.title);
    expect(s.developmentId).toBe('11111111-1111-1111-1111-111111111111');
    expect(s.assumptionId).toBe('x');
    expect(advisor.mock.calls[0][0].events).toHaveLength(2);
    await adviseFor(a, CTX, advisor);
    expect(advisor).toHaveBeenCalledTimes(1);
  });
  it('does not call the model for holding or untested assumptions', async () => {
    const advisor = vi.fn();
    expect(await adviseFor(asm('holding', [ev({ effect: 'supports' })]), CTX, advisor)).toBeNull();
    expect(await adviseFor(asm('untested'), CTX, advisor)).toBeNull();
    expect(advisor).not.toHaveBeenCalled();
  });
  it('returns null when the model declines, and does not cache a failure', async () => {
    expect(await adviseFor({ ...asm('mixed', [ev()]), id: 'assm_declined' }, CTX, vi.fn().mockResolvedValue(null))).toBeNull();
    const failing = { ...asm('mixed', [ev()]), id: 'assm_fail' };
    const advisor = vi.fn().mockRejectedValueOnce(new Error('503')).mockResolvedValue(advice);
    await expect(adviseFor(failing, CTX, advisor)).rejects.toThrow('503');
    expect((await adviseFor(failing, CTX, advisor))!.title).toBe(advice.title);
  });
  it('the evidence key changes when the evidence does', () => {
    expect(evidenceKey(asm('under_pressure', [ev()]))).not.toBe(evidenceKey(asm('under_pressure', [ev(), ev({ developmentId: 'dev_2' })])));
  });
});

describe('ambitionStage', () => {
  it('moves with evidence and action together', () => {
    expect(ambitionStage([]).stage).toBe('planning');
    expect(ambitionStage([{ verdict: 'under_pressure', open: 0 }]).stage).toBe('needs_action');
    expect(ambitionStage([{ verdict: 'under_pressure', open: 1 }, { verdict: 'holding', open: 0 }]).stage).toBe('acting');
    expect(ambitionStage([{ verdict: 'holding', open: 0 }, { verdict: 'untested', open: 0 }]).stage).toBe('on_track');
  });
  it('one unattended assumption outweighs another one being worked on', () => {
    expect(ambitionStage([{ verdict: 'under_pressure', open: 2 }, { verdict: 'mixed', open: 0 }]).stage).toBe('needs_action');
  });
});

describe('rollOverDailyFollowUps', () => {
  let relate: RelateService;
  const action = (id: string, status: string, created: string) => ({ id, ambition_id: 'a1', assumption_id: null, development_id: null, title: 'Ask two installers', status, priority: 'high', due_at: null, review_at: '2026-11-26T05:00:00.000Z', created_at: created, version: 1 });
  const reviewOf = (id: string) => relate.query<{ r: string }>('MATCH (x:Action {id: $id}) RETURN x.reviewAt AS r', { id: `act_${id}` })[0].r;
  beforeEach(() => {
    closeRelate(); relate = initRelate({ dbPath: ':memory:' }); ensureGraphSchema(relate); calls.length = 0;
    relate.transaction((tx) => {
      writeAction(tx, action('c1', 'accepted', '2026-11-20T00:00:00Z'), 'u1');
      writeAction(tx, action('c2', 'accepted', '2026-11-20T00:00:00Z'), 'u1');
      writeAction(tx, action('c3', 'completed', '2026-11-20T00:00:00Z'), 'u1');
      writeAction(tx, action('c4', 'accepted', '2026-09-01T00:00:00Z'), 'u1');
      return null;
    });
  });
  afterEach(() => closeRelate());

  it('reschedules only open, recent actions to the next day, and only for ids it was given', async () => {
    const now = new Date('2026-11-26T06:00:00Z');
    expect(await rollOverDailyFollowUps(['c1', 'c1', 'c3', 'c4'], now)).toBe(1); // c3 is finished, c4 is older than 30 days
    const next = '2026-11-27T06:00:00.000Z';
    expect(reviewOf('c1')).toBe(next);
    expect(reviewOf('c2')).toBe('2026-11-26T05:00:00.000Z'); // not asked for
    expect(reviewOf('c3')).toBe('2026-11-26T05:00:00.000Z');
    expect(reviewOf('c4')).toBe('2026-11-26T05:00:00.000Z');
    expect(calls.find((c) => c.op === 'upsert')!.args[0]).toMatchObject({ commitment_id: 'c1', kind: 'review_due', scheduled_for: next });
  });
  it('does nothing for an empty list', async () => {
    expect(await rollOverDailyFollowUps([])).toBe(0);
    expect(calls).toHaveLength(0);
  });
});

describe('the loop learns from what the person did', () => {
  const commitment = (over: Record<string, unknown> = {}) => ({
    id: 'c1', assumptionId: 'x', title: 'Ask two installers about pricing', status: 'completed', resolutionReason: 'Both said they will pass the charge on; margins fall 4%.',
    resolvedAt: '2026-11-26T10:00:00.000Z', updatedAt: '2026-11-26T10:00:00.000Z', updates: [], ...over,
  }) as never;

  it('turns finished, blocked and dropped actions on this assumption into outcomes, newest first, and ignores open or other ones', () => {
    const out = outcomesFor([
      commitment(),
      commitment({ id: 'c2', status: 'blocked', resolutionReason: null, resolvedAt: null, updatedAt: '2026-11-27T10:00:00.000Z', updates: [{ kind: 'blocked', note: null, blocker: 'No installer replied', nextStep: null, reviewAt: null, createdAt: '', id: 'u' }] }),
      commitment({ id: 'c3', status: 'in_progress' }),
      commitment({ id: 'c4', assumptionId: 'other' }),
    ], 'x');
    expect(out.map((o) => o.id)).toEqual(['c2', 'c1']);
    expect(out[0]).toMatchObject({ status: 'blocked', blocker: 'No installer replied', result: null });
    expect(out[1].result).toContain('margins fall 4%');
  });

  it('a completed action changes the evidence key, so the same suggestion is not served again and can be re-accepted', () => {
    const a = asm('under_pressure', [ev()]);
    expect(evidenceKey(a, outcomesFor([commitment()], 'x'))).not.toBe(evidenceKey(a));
  });

  it.each(['dismissed', 'blocked', 'superseded'])('a %s action is remembered: it is an outcome and changes the key, so the model is told not to repeat it', (status) => {
    const a = asm('under_pressure', [ev()]);
    const out = outcomesFor([commitment({ status, resolutionReason: 'Not relevant any more' })], 'x');
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ title: 'Ask two installers about pricing', status });
    expect(evidenceKey(a, out)).not.toBe(evidenceKey(a));
    expect(outcomesPromptSection(out)).toContain(`"status":"${status}"`);
    expect(outcomesPromptSection(out)).toContain('Do not repeat an approach that was blocked or dropped');
  });

  it('gives the model the person\'s own results and asks again after a completion', async () => {
    const a = { ...asm('under_pressure', [ev()]), id: 'assm_learn' };
    const advisor = vi.fn().mockResolvedValue(advice);
    await adviseFor(a, CTX, advisor);
    const outcomes = outcomesFor([commitment({ assumptionId: 'learn' })], 'learn');
    await adviseFor(a, CTX, advisor, outcomes);
    expect(advisor).toHaveBeenCalledTimes(2);
    expect(advisor.mock.calls[1][0].outcomes[0]).toMatchObject({ title: 'Ask two installers about pricing', status: 'completed' });
  });
});

describe('a suggestion follows the highlighted item', () => {
  it('advises a "holding" assumption that has a challenging report, framed as an early signal', async () => {
    const a = { ...asm('holding', [ev()]), id: 'assm_early' };
    const advisor = vi.fn().mockResolvedValue(advice);
    expect(await adviseFor(a, CTX, advisor)).not.toBeNull();
    expect(advisor.mock.calls[0][0].verdict).toBe('early_signal');
  });

  it('still gives nothing for a holding assumption whose reports all support it', async () => {
    const advisor = vi.fn();
    expect(await adviseFor({ ...asm('holding', [ev({ effect: 'supports' })]), id: 'assm_fine' }, CTX, advisor)).toBeNull();
    expect(advisor).not.toHaveBeenCalled();
  });
});

describe('a suggestion never repeats what the person already did', () => {
  const done = [{ id: 'c9', title: 'Ask two installers how net-metering charges change your pricing', status: 'completed', result: 'Both pass it on.', blocker: null, at: '2026-11-26' }] as never;

  it('treats a reworded copy of a finished action as a repeat and a different step as new', () => {
    expect(repeatedOutcome('Ask two installers how net metering charges change pricing', done)).toBeDefined();
    expect(repeatedOutcome('Re-run your quote template with a 4% lower margin', done)).toBeUndefined();
    expect(repeatedOutcome('Ask', [])).toBeUndefined();
  });

  it('asks again once, naming the finished action, and uses the new proposal', async () => {
    const fresh = { ...advice, title: 'Re-run your quote template with a 4% lower margin' };
    const advisor = vi.fn().mockResolvedValueOnce({ ...advice, title: 'Ask two installers how net metering charges change your pricing' }).mockResolvedValueOnce(fresh);
    const s = await adviseFor({ ...asm('under_pressure', [ev()]), id: 'assm_repeat1' }, CTX, advisor, done);
    expect(s!.title).toBe(fresh.title);
    expect(advisor).toHaveBeenCalledTimes(2);
    expect(advisor.mock.calls[1][0].extraNote).toContain('repeats an action the person already did');
  });

  it('offers nothing when the model repeats it twice', async () => {
    const same = { ...advice, title: 'Ask two installers how net-metering charges change your pricing' };
    const advisor = vi.fn().mockResolvedValue(same);
    expect(await adviseFor({ ...asm('under_pressure', [ev()]), id: 'assm_repeat2' }, CTX, advisor, done)).toBeNull();
    expect(advisor).toHaveBeenCalledTimes(2);
  });

  it('does not ask twice when the first proposal is new', async () => {
    const advisor = vi.fn().mockResolvedValue({ ...advice, title: 'Test a prepaid service plan with three customers' });
    await adviseFor({ ...asm('under_pressure', [ev()]), id: 'assm_repeat3' }, CTX, advisor, done);
    expect(advisor).toHaveBeenCalledTimes(1);
  });
});

describe('the claim check on suggestions', () => {
  it('drops a suggestion that claims confirmation when only one outlet reported', async () => {
    const overstated = { ...advice, why_now: 'Several outlets confirmed the proposed charge.' };
    const a = { ...asm('under_pressure', [ev({ outlets: [{ publisher: 'a', url: 'u' }] })]), id: 'assm_overstated' };
    expect(await adviseFor(a, CTX, vi.fn().mockResolvedValue(overstated))).toBeNull();
  });

  it('keeps a suggestion that is backed by two outlets', async () => {
    const a = { ...asm('under_pressure', [ev()]), id: 'assm_backed' };
    expect(await adviseFor(a, CTX, vi.fn().mockResolvedValue({ ...advice, why_now: 'Two outlets confirmed the proposed charge.' }))).not.toBeNull();
  });
});

describe('stale-suggestion flag', () => {
  const events = [ev({ firstReported: '2026-11-20T00:00:00Z' }), ev({ firstReported: '2026-11-25T00:00:00Z' }), ev({ firstReported: '2026-11-28T00:00:00Z', effect: 'supports' })];
  it('counts only events first reported after the action was added', () => {
    expect(newEvidenceSince(events, '2026-11-24T00:00:00Z')).toBe(2);
    expect(newEvidenceSince(events, '2026-11-28T00:00:00Z')).toBe(0);
    expect(newEvidenceSince(events, '2026-11-01T00:00:00Z')).toBe(3);
  });
  it('is 0 when the creation time is missing or invalid, never a false alarm', () => {
    expect(newEvidenceSince(events, '')).toBe(0);
    expect(newEvidenceSince([], '2026-11-01T00:00:00Z')).toBe(0);
  });
});

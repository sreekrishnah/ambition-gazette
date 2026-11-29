process.env.NODE_ENV = 'test';
process.env.AUTH_SECRET = 'a'.repeat(32);
process.env.GEMINI_API_KEY = 'test-gemini-key';
process.env.SUPABASE_URL = 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The Supabase implementation is replaced by spies; everything else (graph, belief logic, outbox) is real.
const sb = {
  sbListAssumptions: vi.fn(), sbCreateAssumption: vi.fn(), sbUpdateAssumption: vi.fn(), sbDeleteAssumption: vi.fn(),
  sbDecideAssumption: vi.fn(), sbRecordSignal: vi.fn(), sbRetractSignals: vi.fn(),
};
vi.mock('../src/services/assumptionsBacking', async (orig) => ({ ...(await orig<typeof import('../src/services/assumptionsBacking')>()), sbListAssumptions: (...a: unknown[]) => sb.sbListAssumptions(...a), sbCreateAssumption: (...a: unknown[]) => sb.sbCreateAssumption(...a), sbUpdateAssumption: (...a: unknown[]) => sb.sbUpdateAssumption(...a), sbDeleteAssumption: (...a: unknown[]) => sb.sbDeleteAssumption(...a), sbDecideAssumption: (...a: unknown[]) => sb.sbDecideAssumption(...a), sbRecordSignal: (...a: unknown[]) => sb.sbRecordSignal(...a), sbRetractSignals: (...a: unknown[]) => sb.sbRetractSignals(...a) }));
vi.mock('../src/services/graphSync', async (orig) => ({ ...(await orig<typeof import('../src/services/graphSync')>()), ensureUserSynced: async () => undefined }));
vi.mock('../src/services/assumptionFactors', () => ({ backfillAssumptionFactors: async () => 0 })); // keeps the test off the embedding model
vi.mock('../src/lib/supabase', () => ({ supabase: {}, unwrap: () => [], unwrapMaybe: () => null, unwrapVoid: () => undefined }));

import { deriveBelief, storedStatus } from '../src/domain/beliefs';
import { errors } from '../src/lib/errors';
import { closeRelate, initRelate, RelateService } from '../src/lib/relate';
import { backingStatus, flushBacking } from '../src/services/backing';
import { ensureGraphSchema } from '../src/services/graphRetrieval';
import { writeUserGraph } from '../src/services/graphSync';
import { createAssumption, decideAssumption, deleteAssumption, listAssumptions, recordSignal, retractSignals, toSignal, updateAssumption } from '../src/services/assumptions';

const USER = '11111111-1111-4111-8111-111111111111';
const AMB = '33333333-3333-4333-8333-333333333333';
const DEV = '55555555-5555-4555-8555-555555555555';
const signal = (over = {}) => ({ developmentId: DEV, effect: 'challenges' as const, reason: 'Charges proposed', reconsider: 'Does pricing hold?', confidence: 0.9, publisherCount: 3, occurredAt: new Date().toISOString(), ...over });
const queued = (r: RelateService) => Number(r.query<{ n: number }>("MATCH (o:Outbox) WHERE o.state = 'pending' RETURN count(o) AS n")[0].n);

describe('assumptions: Relate first, Supabase backing', () => {
  let relate: RelateService;
  beforeEach(() => {
    closeRelate(); relate = initRelate({ dbPath: ':memory:' }); ensureGraphSchema(relate);
    writeUserGraph(relate, { userId: USER, name: 'Asha', ambitions: [{ id: AMB, title: 'Solar', horizon: '3y' }], assumptions: [], signals: [], developments: [], stories: [], sources: [] });
    for (const f of Object.values(sb)) f.mockReset().mockResolvedValue(undefined);
    sb.sbListAssumptions.mockResolvedValue([]);
  });
  afterEach(() => closeRelate());

  it('creates in the graph, backs up with the same id, and lists from the graph', async () => {
    const a = await createAssumption(USER, AMB, 'Net metering continues');
    expect(a).toMatchObject({ statement: 'Net metering continues', status: 'holding', ambition_id: AMB });
    expect(sb.sbCreateAssumption).toHaveBeenCalledWith(USER, AMB, 'Net metering continues', a.id);
    expect(queued(relate)).toBe(0);
    expect((await listAssumptions(USER, AMB)).map((x) => x.id)).toEqual([a.id]);
    expect(await listAssumptions(USER, '99999999-9999-4999-8999-999999999999')).toEqual([]);
  });

  it('enforces the limit and the ambition in the graph, before anything is queued', async () => {
    for (let i = 0; i < 8; i++) await createAssumption(USER, AMB, `Assumption number ${i}`);
    await expect(createAssumption(USER, AMB, 'One more than allowed')).rejects.toThrow(/At most 8/);
    await expect(createAssumption(USER, '99999999-9999-4999-8999-999999999999', 'Unknown ambition here')).rejects.toThrow(/not found/i);
    expect(queued(relate)).toBe(0);
  });

  it('survives a Supabase outage: the assumption exists, is reported pending, and is delivered later', async () => {
    sb.sbCreateAssumption.mockRejectedValueOnce(new Error('ETIMEDOUT'));
    const a = await createAssumption(USER, AMB, 'Net metering continues');
    expect(backingStatus(USER)).toEqual({ pending: 1, conflict: 0 });
    expect((await listAssumptions(USER, AMB))[0].id).toBe(a.id);
    await flushBacking();
    expect(sb.sbCreateAssumption).toHaveBeenCalledTimes(2);
    expect(backingStatus(USER).pending).toBe(0);
  });

  it('does not create a second backing row when the first replay was already applied', async () => {
    sb.sbCreateAssumption.mockRejectedValueOnce(new Error('socket hang up'));
    const a = await createAssumption(USER, AMB, 'Net metering continues');
    sb.sbListAssumptions.mockResolvedValue([{ id: a.id }]);
    await flushBacking();
    expect(sb.sbCreateAssumption).toHaveBeenCalledTimes(1);
  });

  it('a judgment is written to the graph first and moves the assumption; retracting it moves it back; order is kept for the backing', async () => {
    const a = await createAssumption(USER, AMB, 'Net metering continues');
    const s = signal();
    sb.sbRecordSignal.mockRejectedValue(new Error('down')); // keep both records queued so their order can be checked
    sb.sbRetractSignals.mockRejectedValue(new Error('down'));
    await recordSignal(USER, a.id, s);
    const expected = storedStatus(deriveBelief([toSignal({ development_id: DEV, effect: 'challenges', publisher_count: 3, created_at: new Date().toISOString() })], null).state);
    const after = (await listAssumptions(USER, AMB))[0];
    expect(after.status).toBe(expected);
    expect(after.status).not.toBe('holding');
    expect(after.challenge_reason).toBe('Charges proposed');
    expect(after.challenged_by_development_id).toBe(DEV);
    await retractSignals(USER, DEV);
    expect((await listAssumptions(USER, AMB))[0].status).toBe('holding');
    expect(relate.query('MATCH ()-[t:TESTS]->(:Assumption) RETURN t.effect AS e')).toEqual([]);
    sb.sbRecordSignal.mockClear(); sb.sbRetractSignals.mockClear();
    const order: string[] = [];
    sb.sbRecordSignal.mockImplementation(async () => { order.push('record'); });
    sb.sbRetractSignals.mockImplementation(async () => { order.push('retract'); });
    await flushBacking();
    expect(order).toEqual(['record', 'retract']);
  });

  it('editing the statement resets the belief and drops earlier evidence; deleting removes it and queues the delete', async () => {
    const a = await createAssumption(USER, AMB, 'Net metering continues');
    await recordSignal(USER, a.id, signal());
    const edited = await updateAssumption(USER, AMB, a.id, { statement: 'Net metering continues until 2028' });
    expect(edited).toMatchObject({ status: 'holding', statement: 'Net metering continues until 2028', decided_at: null });
    expect(relate.query('MATCH ()-[t:TESTS]->(:Assumption) RETURN t.effect AS e')).toEqual([]);
    expect(sb.sbUpdateAssumption).toHaveBeenCalledWith(USER, AMB, a.id, { statement: 'Net metering continues until 2028' });
    await deleteAssumption(USER, AMB, a.id);
    expect(await listAssumptions(USER, AMB)).toEqual([]);
    expect(sb.sbDeleteAssumption).toHaveBeenCalledWith(USER, AMB, a.id);
    await deleteAssumption(USER, AMB, a.id); // twice is fine
    expect(sb.sbDeleteAssumption).toHaveBeenCalledTimes(1);
  });

  it('a decision is recorded in the graph and replayed; evidence before it stops counting', async () => {
    const a = await createAssumption(USER, AMB, 'Net metering continues');
    await recordSignal(USER, a.id, signal({ occurredAt: '2026-11-01T00:00:00.000Z' }));
    await new Promise((r) => setTimeout(r, 5));
    const decided = await decideAssumption(USER, AMB, a.id, 'keep');
    expect(decided.decided_at).toBeTruthy();
    expect(decided.status).toBe('holding');
    expect(sb.sbDecideAssumption).toHaveBeenCalledWith(USER, AMB, a.id, 'keep');
    await expect(decideAssumption(USER, AMB, '88888888-8888-4888-8888-888888888888', 'keep')).rejects.toThrow(/not found/i);
  });

  it('a record Supabase rejects parks the user\'s judgments as a conflict and holds later ones', async () => {
    const a = await createAssumption(USER, AMB, 'Net metering continues');
    sb.sbRecordSignal.mockRejectedValueOnce(errors.validation('bad row'));
    await recordSignal(USER, a.id, signal());
    expect(backingStatus(USER)).toEqual({ pending: 0, conflict: 1 });
    await recordSignal(USER, a.id, signal({ developmentId: '66666666-6666-4666-8666-666666666666' }));
    expect(sb.sbRecordSignal).toHaveBeenCalledTimes(1);
    expect(queued(relate)).toBe(1);
  });
});

process.env.NODE_ENV = 'test';
process.env.AUTH_SECRET = 'a'.repeat(32);
process.env.GEMINI_API_KEY = 'test-gemini-key';
process.env.SUPABASE_URL = 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/services/graphSync', async (orig) => ({ ...(await orig<typeof import('../src/services/graphSync')>()), ensureUserSynced: async () => undefined }));
vi.mock('../src/services/assumptionFactors', () => ({ backfillAssumptionFactors: async () => 0 })); // keeps the test off the embedding model

import { deriveBelief, storedStatus } from '../src/domain/beliefs';
import { closeRelate, initRelate, RelateService } from '../src/lib/relate';
import { ensureGraphSchema } from '../src/services/graphRetrieval';
import { writeUserGraph } from './fixtures/seedUser';
import { createAssumption, decideAssumption, deleteAssumption, listAssumptions, recordSignal, retractSignals, toSignal, updateAssumption } from '../src/services/assumptions';

const USER = '11111111-1111-4111-8111-111111111111';
const AMB = '33333333-3333-4333-8333-333333333333';
const DEV = '55555555-5555-4555-8555-555555555555';
const signal = (over = {}) => ({ developmentId: DEV, effect: 'challenges' as const, reason: 'Charges proposed', reconsider: 'Does pricing hold?', confidence: 0.9, publisherCount: 3, occurredAt: new Date().toISOString(), ...over });

describe('assumptions live in Relate and nowhere else', () => {
  let relate: RelateService;
  beforeEach(() => {
    closeRelate(); relate = initRelate({ dbPath: ':memory:' }); ensureGraphSchema(relate);
    writeUserGraph(relate, { userId: USER, name: 'Asha', ambitions: [{ id: AMB, title: 'Solar', horizon: '3y' }], assumptions: [], signals: [], developments: [], stories: [], sources: [] });
    relate.executeWrite("MERGE (d:Development {id: $id}) SET d.headline = 'Govt proposes charges'", { id: `dev_${DEV}` });
  });
  afterEach(() => closeRelate());

  it('creates in the graph and lists from the graph', async () => {
    const a = await createAssumption(USER, AMB, 'Net metering continues');
    expect(a).toMatchObject({ statement: 'Net metering continues', status: 'holding', ambition_id: AMB });
    expect((await listAssumptions(USER, AMB)).map((x) => x.id)).toEqual([a.id]);
    expect(await listAssumptions(USER, '99999999-9999-4999-8999-999999999999')).toEqual([]);
  });

  it('enforces the limit and the ambition', async () => {
    for (let i = 0; i < 8; i++) await createAssumption(USER, AMB, `Assumption number ${i}`);
    await expect(createAssumption(USER, AMB, 'One more than allowed')).rejects.toThrow(/At most 8/);
    await expect(createAssumption(USER, '99999999-9999-4999-8999-999999999999', 'Unknown ambition here')).rejects.toThrow(/not found/i);
  });

  it('a judgement moves the assumption; retracting it moves it back', async () => {
    const a = await createAssumption(USER, AMB, 'Net metering continues');
    await recordSignal(USER, a.id, signal());
    const expected = storedStatus(deriveBelief([toSignal({ development_id: DEV, effect: 'challenges', publisher_count: 3, created_at: new Date().toISOString() })], null).state);
    const after = (await listAssumptions(USER, AMB))[0];
    expect(after.status).toBe(expected);
    expect(after.status).not.toBe('holding');
    expect(after.challenge_reason).toBe('Charges proposed');
    expect(after.challenged_by_development_id).toBe(DEV);
    await retractSignals(USER, DEV);
    expect((await listAssumptions(USER, AMB))[0].status).toBe('holding');
    expect(relate.query('MATCH ()-[t:TESTS]->(:Assumption) RETURN t.effect AS e')).toEqual([]);
  });

  it('a judgement about a development that is not in the graph is refused, not invented', async () => {
    const a = await createAssumption(USER, AMB, 'Net metering continues');
    await expect(recordSignal(USER, a.id, signal({ developmentId: '66666666-6666-4666-8666-666666666666' }))).rejects.toThrow(/not found/i);
    expect(relate.query('MATCH (d:Development) RETURN count(d) AS n')).toEqual([{ n: 1 }]);
  });

  it('editing the statement resets the belief and drops earlier evidence; deleting removes it, and so does a second delete', async () => {
    const a = await createAssumption(USER, AMB, 'Net metering continues');
    await recordSignal(USER, a.id, signal());
    const edited = await updateAssumption(USER, AMB, a.id, { statement: 'Net metering continues until 2028' });
    expect(edited).toMatchObject({ status: 'holding', statement: 'Net metering continues until 2028', decided_at: null });
    expect(relate.query('MATCH ()-[t:TESTS]->(:Assumption) RETURN t.effect AS e')).toEqual([]);
    await deleteAssumption(USER, AMB, a.id);
    expect(await listAssumptions(USER, AMB)).toEqual([]);
    await deleteAssumption(USER, AMB, a.id);
  });

  it('a decision is kept as history in the graph; evidence before it stops counting', async () => {
    const a = await createAssumption(USER, AMB, 'Net metering continues');
    await recordSignal(USER, a.id, signal({ occurredAt: '2026-11-01T00:00:00.000Z' }));
    await new Promise((r) => setTimeout(r, 5));
    const decided = await decideAssumption(USER, AMB, a.id, 'keep');
    expect(decided.decided_at).toBeTruthy();
    expect(decided.status).toBe('holding');
    expect(relate.query('MATCH (:Assumption)-[:DECIDED]->(d:AssumptionDecision) RETURN d.decision AS d')).toEqual([{ d: 'keep' }]);
    await expect(decideAssumption(USER, AMB, '88888888-8888-4888-8888-888888888888', 'keep')).rejects.toThrow(/not found/i);
    await deleteAssumption(USER, AMB, a.id);
    expect(relate.query('MATCH (d:AssumptionDecision) RETURN count(d) AS n')).toEqual([{ n: 0 }]);
  });
});

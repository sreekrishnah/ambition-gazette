process.env.NODE_ENV = 'test';
process.env.AUTH_SECRET = 'a'.repeat(32);
process.env.GEMINI_API_KEY = 'test-gemini-key';
process.env.SUPABASE_URL = 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The log rows (updates, evidence, notifications, observations) go through the row adapter; this stand-in records what is written to which table.
const writes: Array<{ table: string; op: string; payload: unknown }> = [];
vi.mock('../src/lib/supabase', () => {
  const builder = (table: string): unknown =>
    new Proxy({}, {
      get: (_t, op: string) => {
        if (op === 'then') return (resolve: (v: unknown) => void) => resolve({ data: null, error: null });
        return (payload?: unknown) => { if (['insert', 'update', 'upsert'].includes(op)) writes.push({ table, op, payload }); return builder(table); };
      },
    });
  return { supabase: { from: (t: string) => builder(t) }, unwrap: (_l: string, r: { data: unknown }) => r.data ?? [], unwrapMaybe: (_l: string, r: { data: unknown }) => r.data ?? null, unwrapVoid: () => undefined };
});

import { closeRelate, initRelate, RelateService } from '../src/lib/relate';
import { actionRecords } from '../src/services/actionNodes';
import { createAction, reassessCommitment, updateAction } from '../src/services/actionStore';
import { listCommitments } from '../src/services/commitments';
import { ensureGraphSchema } from '../src/services/graphRetrieval';
import { writeUserGraph } from './fixtures/seedUser';

const USER = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const AMB = '33333333-3333-4333-8333-333333333333';
const ASM = '44444444-4444-4444-8444-444444444444';
const DEV = '55555555-5555-4555-8555-555555555555';
const plan = () => ({
  userId: USER, name: 'Asha', ambitions: [{ id: AMB, title: 'Solar', horizon: '3y' }],
  assumptions: [{ id: ASM, ambition_id: AMB, statement: 'Net metering continues', status: 'holding' }],
  signals: [], developments: [{ id: DEV, story_id: 'st', headline: 'Govt proposes charges', occurred_at: '2026-11-24T00:00:00Z', evidence_strength: 'strong', embedding: null }],
  stories: [{ id: 'st', title: 'Story', category: 'policy' }], sources: [],
});
const input = (over = {}) => ({ ambitionId: AMB, assumptionId: ASM, title: 'Ask two installers', priority: 'high' as const, reviewAt: '2026-11-27T00:00:00.000Z', ...over });
const wrote = (table: string) => writes.filter((w) => w.table === table);

describe('actions: the node is the record', () => {
  let relate: RelateService;
  beforeEach(() => {
    closeRelate(); relate = initRelate({ dbPath: ':memory:' }); ensureGraphSchema(relate); writeUserGraph(relate, plan()); writes.length = 0;
  });
  afterEach(() => closeRelate());

  it('creates one Action node, tied to its ambition, assumption and development, and nothing else', async () => {
    const a = await createAction(USER, input({ developmentId: DEV }));
    expect(a).toMatchObject({ status: 'proposed', version: 1, title: 'Ask two installers', ambitionTitle: 'Solar' });
    const edges = relate.query<{ t: string }>('MATCH (x:Action {id: $id})-[r]-() RETURN DISTINCT type(r) AS t ORDER BY t', { id: `act_${a.id}` }).map((r) => r.t);
    expect(edges).toEqual(['ADDRESSES', 'HAS_ACTION', 'TRIGGERED_BY']);
    expect(relate.query('MATCH (o:Outbox) RETURN o.id AS id')).toEqual([]);
    expect(writes).toEqual([]); // no row copy anywhere
  });

  it('is idempotent by key and by development plus wording', async () => {
    const a = await createAction(USER, input({ idempotencyKey: 'loop-key-1' }));
    expect((await createAction(USER, input({ idempotencyKey: 'loop-key-1', title: 'different words' }))).id).toBe(a.id);
    const d = await createAction(USER, input({ title: 'Check the SOLAR rule!', developmentId: DEV }));
    expect((await createAction(USER, input({ title: 'check the solar rule', developmentId: DEV }))).id).toBe(d.id);
    expect(actionRecords({ userId: USER })).toHaveLength(2);
  });

  it('rejects an unknown ambition, assumption or development before writing anything', async () => {
    const nope = '99999999-9999-4999-8999-999999999999';
    await expect(createAction(USER, input({ ambitionId: nope }))).rejects.toThrow(/not found/i);
    await expect(createAction(USER, input({ assumptionId: nope }))).rejects.toThrow(/not found/i);
    await expect(createAction(USER, input({ developmentId: nope }))).rejects.toThrow(/not found/i);
    await expect(createAction(OTHER, input())).rejects.toThrow(/not found/i); // someone else's ambition
    expect(actionRecords()).toEqual([]);
  });

  it('enforces the lifecycle and the version, bumps the version, and logs the change', async () => {
    const a = await createAction(USER, input());
    await expect(updateAction(USER, a.id, { kind: 'completed', note: 'x' })).rejects.toThrow(/Cannot change a proposed/);
    await expect(updateAction(USER, a.id, { kind: 'accepted', expectedVersion: 7 })).rejects.toThrow(/changed elsewhere/);
    const b = await updateAction(USER, a.id, { kind: 'accepted', reviewAt: '2026-11-28T00:00:00.000Z', expectedVersion: 1 });
    expect(b).toMatchObject({ status: 'accepted', version: 2, reviewAt: '2026-11-28T00:00:00.000Z' });
    expect(b.acceptedAt).toBeTruthy();
    expect(actionRecords({ userId: USER })[0]).toMatchObject({ status: 'accepted', version: 2 });
    expect(wrote('commitment_updates')).toMatchObject([{ payload: { commitment_id: a.id, user_id: USER, kind: 'accepted' } }]);
    expect(wrote('commitment_notifications')).toMatchObject([{ payload: { commitment_id: a.id, kind: 'review_due', scheduled_for: '2026-11-28T00:00:00.000Z' } }]);
    await expect(updateAction(USER, a.id, { kind: 'progress', expectedVersion: 1 })).rejects.toThrow(/changed elsewhere/); // a second writer with the old version loses
  });

  it('closing records when and why, keeps the evidence, and refuses further change', async () => {
    const a = await createAction(USER, input());
    await updateAction(USER, a.id, { kind: 'accepted' });
    await updateAction(USER, a.id, { kind: 'progress', note: 'started' });
    const done = await updateAction(USER, a.id, { kind: 'completed', note: 'Two quotes in hand', evidence: { url: 'https://example.com/quote' } });
    expect(done).toMatchObject({ status: 'completed', resolutionReason: 'Two quotes in hand' });
    expect(done.resolvedAt).toBeTruthy();
    expect(wrote('commitment_evidence')).toMatchObject([{ payload: { commitment_id: a.id, url: 'https://example.com/quote' } }]);
    await expect(updateAction(USER, a.id, { kind: 'progress' })).rejects.toThrow(/Cannot change a completed/);
  });

  it("another person's action is not found, for update and reassessment alike", async () => {
    const a = await createAction(USER, input());
    await expect(updateAction(OTHER, a.id, { kind: 'accepted' })).rejects.toThrow(/not found/i);
    await expect(reassessCommitment(OTHER, a.id, { recommendation: 'continue', reason: 'still fine' })).rejects.toThrow(/not found/i);
  });

  it('a "close" reassessment supersedes the action; "continue" only logs the answer', async () => {
    const a = await createAction(USER, input({ developmentId: DEV }));
    await updateAction(USER, a.id, { kind: 'accepted' });
    await reassessCommitment(USER, a.id, { recommendation: 'continue', reason: 'Nothing changed for us' });
    expect(wrote('commitment_reassessments')).toHaveLength(1);
    expect(actionRecords({ userId: USER })[0].status).toBe('accepted');
    const closed = await reassessCommitment(USER, a.id, { recommendation: 'close', reason: 'The rule no longer applies' });
    expect(closed).toMatchObject({ status: 'superseded', resolutionReason: 'No longer justified after reassessment' });
  });

  it('the list is read from the nodes, soonest review first, with the due count', async () => {
    const late = await createAction(USER, input({ title: 'Later thing', reviewAt: '2099-01-01T00:00:00.000Z' }));
    const soon = await createAction(USER, input({ title: 'Sooner thing', reviewAt: '2020-01-01T00:00:00.000Z' }));
    await updateAction(USER, soon.id, { kind: 'accepted' });
    const { commitments, dueCount } = await listCommitments(USER);
    expect(commitments.map((c) => c.id)).toEqual([soon.id, late.id]);
    expect(dueCount).toBe(1);
    expect((await listCommitments(OTHER)).commitments).toEqual([]);
  });
});

process.env.NODE_ENV = 'test';
process.env.AUTH_SECRET = 'a'.repeat(32);
process.env.GEMINI_API_KEY = 'test-gemini-key';
process.env.SUPABASE_URL = 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Supabase stand-in: only the one lookup the outbox makes ("does this action exist, at what version?").
let backingRow: { id: string; version: number } | null = null;
vi.mock('../src/lib/supabase', () => {
  const builder: unknown = new Proxy({}, { get: (_t, op: string) => (op === 'maybeSingle' ? () => Promise.resolve({ data: backingRow, error: null }) : () => builder) });
  return { supabase: { from: () => builder }, unwrap: (_l: string, r: { data: unknown }) => r.data, unwrapMaybe: (_l: string, r: { data: unknown }) => r.data, unwrapVoid: () => undefined };
});
const createCommitment = vi.fn();
const updateCommitment = vi.fn();
vi.mock('../src/services/commitments', async (orig) => ({ ...(await orig<typeof import('../src/services/commitments')>()), createCommitment: (...a: unknown[]) => createCommitment(...a), updateCommitment: (...a: unknown[]) => updateCommitment(...a) }));
vi.mock('../src/services/graphSync', async (orig) => ({ ...(await orig<typeof import('../src/services/graphSync')>()), ensureUserSynced: async () => undefined }));

import { errors } from '../src/lib/errors';
import { closeRelate, initRelate, RelateService } from '../src/lib/relate';
import { ensureGraphSchema } from '../src/services/graphRetrieval';
import { reconcileActions, writeUserGraph, type ActionRow } from '../src/services/graphSync';
import { backingStatus, createAction, flushOutbox, overlayGraph, readAction, updateAction } from '../src/services/actionStore';

const USER = '11111111-1111-4111-8111-111111111111';
const AMB = '33333333-3333-4333-8333-333333333333';
const ASM = '44444444-4444-4444-8444-444444444444';
const DEV = '55555555-5555-4555-8555-555555555555';
const plan = () => ({
  userId: USER, name: 'Asha', ambitions: [{ id: AMB, title: 'Solar', horizon: '3y' }],
  assumptions: [{ id: ASM, ambition_id: AMB, statement: 'Net metering continues', status: 'holding' }],
  signals: [], developments: [], stories: [], sources: [], actions: [] as ActionRow[],
});
const input = (over = {}) => ({ ambitionId: AMB, assumptionId: ASM, title: 'Ask two installers', priority: 'high' as const, reviewAt: '2026-11-27T00:00:00.000Z', ...over });
const outboxCount = (r: RelateService, state: string) => Number(r.query<{ n: number }>(`MATCH (o:Outbox) WHERE o.state = '${state}' RETURN count(o) AS n`)[0].n);

describe('action store: Relate first, Supabase backing', () => {
  let relate: RelateService;
  beforeEach(() => {
    closeRelate(); relate = initRelate({ dbPath: ':memory:' }); ensureGraphSchema(relate); writeUserGraph(relate, plan());
    backingRow = null; createCommitment.mockReset().mockResolvedValue({}); updateCommitment.mockReset().mockResolvedValue({});
  });
  afterEach(() => closeRelate());

  it('creates in the graph, then backs it up to Supabase with the same id, and clears the outbox', async () => {
    const a = await createAction(USER, input());
    expect(a).toMatchObject({ status: 'proposed', version: 1, backing: 'synced', title: 'Ask two installers' });
    expect(createCommitment).toHaveBeenCalledWith(USER, expect.objectContaining({ id: a.id, title: 'Ask two installers' }));
    expect(outboxCount(relate, 'pending')).toBe(0);
  });

  it('still works when Supabase is down: the action exists, is marked pending, and is delivered later', async () => {
    createCommitment.mockRejectedValueOnce(new Error('connect ETIMEDOUT'));
    const a = await createAction(USER, input());
    expect(readAction(USER, a.id)).toMatchObject({ backing: 'pending' });
    expect(backingStatus(USER)).toEqual({ pending: 1, conflict: 0 });
    expect(await flushOutbox()).toMatchObject({ flushed: 1, pending: 0 });
    expect(readAction(USER, a.id)!.backing).toBe('synced');
  });

  it('a replay after a lost response does not create a second row', async () => {
    createCommitment.mockRejectedValueOnce(new Error('socket hang up'));
    const a = await createAction(USER, input());
    backingRow = { id: a.id, version: 1 }; // Supabase did get it
    await flushOutbox();
    expect(createCommitment).toHaveBeenCalledTimes(1);
    expect(readAction(USER, a.id)!.backing).toBe('synced');
  });

  it('is idempotent by key and by development plus wording', async () => {
    const a = await createAction(USER, input({ idempotencyKey: 'loop-key-1' }));
    const b = await createAction(USER, input({ idempotencyKey: 'loop-key-1', title: 'different words' }));
    expect(b.id).toBe(a.id);
    const d = await createAction(USER, input({ title: 'Check the SOLAR rule!', developmentId: DEV }));
    const e = await createAction(USER, input({ title: 'check the solar rule', developmentId: DEV }));
    expect(e.id).toBe(d.id);
  });

  it('rejects an unknown ambition or assumption before writing anything', async () => {
    await expect(createAction(USER, input({ ambitionId: '99999999-9999-4999-8999-999999999999' }))).rejects.toThrow(/not found/i);
    await expect(createAction(USER, input({ assumptionId: '99999999-9999-4999-8999-999999999999' }))).rejects.toThrow(/not found/i);
    expect(outboxCount(relate, 'pending')).toBe(0);
  });

  it('enforces the lifecycle and the version in the graph, bumps the version, and queues the change with its base version', async () => {
    const a = await createAction(USER, input());
    await expect(updateAction(USER, a.id, { kind: 'completed', note: 'x' })).rejects.toThrow(/Cannot change a proposed/);
    await expect(updateAction(USER, a.id, { kind: 'accepted', expectedVersion: 7 })).rejects.toThrow(/changed elsewhere/);
    backingRow = { id: a.id, version: 1 };
    const b = await updateAction(USER, a.id, { kind: 'accepted', reviewAt: '2026-11-28T00:00:00.000Z' });
    expect(b).toMatchObject({ status: 'accepted', version: 2, reviewAt: '2026-11-28T00:00:00.000Z', backing: 'synced' });
    expect(b.acceptedAt).toBeTruthy();
    expect(updateCommitment).toHaveBeenCalledWith(USER, a.id, expect.objectContaining({ kind: 'accepted', expectedVersion: 1 }));
  });

  it('a change Supabase rejects parks the action as conflict and holds its later changes', async () => {
    const a = await createAction(USER, input());
    backingRow = { id: a.id, version: 1 };
    updateCommitment.mockRejectedValueOnce(errors.validation('Cannot change a proposed commitment to accepted.'));
    const b = await updateAction(USER, a.id, { kind: 'accepted' });
    expect(b.backing).toBe('conflict');
    expect(backingStatus(USER)).toEqual({ pending: 0, conflict: 1 });
    await updateAction(USER, a.id, { kind: 'progress', note: 'started' });
    expect(updateCommitment).toHaveBeenCalledTimes(1); // the second change waits behind the rejected one
    expect(outboxCount(relate, 'pending')).toBe(1);
  });

  it('skips a queued update that Supabase has already applied', async () => {
    const a = await createAction(USER, input());
    updateCommitment.mockRejectedValueOnce(new Error('ETIMEDOUT'));
    backingRow = { id: a.id, version: 1 };
    await updateAction(USER, a.id, { kind: 'accepted' });
    backingRow = { id: a.id, version: 2 }; // it had been applied after all
    await flushOutbox();
    expect(updateCommitment).toHaveBeenCalledTimes(1);
    expect(readAction(USER, a.id)!.backing).toBe('synced');
  });

  it('sync never overwrites a pending action, but restores a missing one and adopts a newer synced one', async () => {
    createCommitment.mockRejectedValue(new Error('down'));
    const a = await createAction(USER, input());
    const stale: ActionRow = { id: a.id, ambition_id: AMB, assumption_id: ASM, development_id: null, title: 'STALE FROM SUPABASE', status: 'dismissed', priority: 'low', due_at: null, review_at: null, created_at: a.createdAt, version: 5 };
    relate.transaction((tx) => reconcileActions(tx, [stale], USER));
    expect(readAction(USER, a.id)).toMatchObject({ title: 'Ask two installers', status: 'proposed' }); // pending wins
    const lost: ActionRow = { ...stale, id: '77777777-7777-4777-8777-777777777777', title: 'Restored after a wipe' };
    relate.transaction((tx) => reconcileActions(tx, [lost], USER));
    expect(readAction(USER, lost.id)).toMatchObject({ title: 'Restored after a wipe', backing: 'synced' });
    relate.transaction((tx) => reconcileActions(tx, [{ ...lost, title: 'Changed by another writer', version: 6 }], USER));
    expect(readAction(USER, lost.id)!.title).toBe('Changed by another writer');
  });

  it('the Action Center list shows graph truth over a stale Supabase row, and graph-only actions', async () => {
    createCommitment.mockRejectedValue(new Error('down'));
    const a = await createAction(USER, input());
    const listed = overlayGraph(USER, { commitments: [], dueCount: 0 } as never);
    expect(listed.commitments.map((c) => c.id)).toEqual([a.id]);
    const stale = { id: a.id, title: 'old', status: 'proposed', reviewAt: null, version: 0, updates: [], pendingNotifications: [] };
    const merged = overlayGraph(USER, { commitments: [stale], dueCount: 0 } as never);
    expect(merged.commitments[0]).toMatchObject({ title: 'Ask two installers', version: 1 });
  });
});

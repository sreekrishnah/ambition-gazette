process.env.NODE_ENV = 'test';
process.env.AUTH_SECRET = 'a'.repeat(32);
process.env.GEMINI_API_KEY = 'test-gemini-key';
process.env.SUPABASE_URL = 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';

import { beforeEach, describe, expect, it, vi } from 'vitest';

type Op = { op: string; args: unknown[] };
const calls: Array<{ table: string; ops: Op[] }> = [];
// Per-table canned results; maybeSingle/limit-less reads get `one`, list reads get `many`.
let db: Record<string, { one?: unknown; many?: unknown[] }> = {};
vi.mock('../src/lib/supabase', () => {
  const builder = (table: string, ops: Op[]): unknown => new Proxy({}, {
    get: (_t, op: string) => {
      if (op === 'then') return (res: (v: unknown) => void) => {
        calls.push({ table, ops });
        const t = db[table] ?? {};
        res({ data: ops.some((o) => o.op === 'maybeSingle') ? (t.one ?? null) : (t.many ?? []), error: null });
      };
      return (...args: unknown[]) => builder(table, [...ops, { op, args }]);
    },
  });
  return {
    supabase: { from: (t: string) => builder(t, []) },
    unwrap: (_l: string, r: { data: unknown }) => r.data,
    unwrapMaybe: (_l: string, r: { data: unknown }) => r.data,
    unwrapVoid: () => undefined,
  };
});

vi.mock('../src/services/corpus', () => ({
  corpus: {
    developments: () => [{ id: 'd0', storyId: 's1', occurredAt: '2026-11-01T00:00:00Z', headline: 'Original' }],
    developmentsOfStory: () => [{ id: 'd1', storyId: 's1', occurredAt: '2026-11-05T00:00:00Z', headline: 'Charges announced' }],
  },
}));

import { queueEventReassessments } from '../src/services/commitmentMaintenance';
import { reassessCommitment } from '../src/services/actionStore';

import { closeRelate, initRelate } from '../src/lib/relate';
import { writeAction } from '../src/services/actionNodes';
import { ensureGraphSchema } from '../src/services/graphRetrieval';

const ACTION = { id: 'c1', ambition_id: 'a1', assumption_id: 'x', development_id: 'd0', title: 'Ask two installers', expected_outcome: 'Know the margin', priority: 'high', status: 'accepted', review_at: null, due_at: null, created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z', version: 1 };
function seedAction() { closeRelate(); const relate = initRelate({ dbPath: ':memory:' }); ensureGraphSchema(relate); relate.transaction((tx) => { writeAction(tx, ACTION, 'u1'); return null; }); }

const writes = (table: string, op: string) => calls.filter((c) => c.table === table && c.ops.some((o) => o.op === op));

beforeEach(() => {
  seedAction();
  calls.length = 0;
  db = {
    commitment_job_runs: { one: { id: 'run1' } },
  };
});

describe('queueEventReassessments', () => {
  it('queues a pending notification and records no reassessment or reassessed update', async () => {
    expect(await queueEventReassessments(new Date('2026-11-06T10:00:00Z'))).toBe(1);
    const inserted = writes('commitment_notifications', 'insert');
    expect(inserted).toHaveLength(1);
    expect(inserted[0].ops.find((o) => o.op === 'insert')?.args[0]).toMatchObject({ commitment_id: 'c1', kind: 'reassessment_ready' });
    expect(writes('commitment_reassessments', 'insert')).toHaveLength(0);
    expect(writes('commitment_reassessments', 'upsert')).toHaveLength(0);
    expect(writes('commitment_updates', 'insert')).toHaveLength(0);
  });

  it('does not queue again while a notification is still pending', async () => {
    db.commitment_notifications = { many: [{ commitment_id: 'c1' }] };
    expect(await queueEventReassessments(new Date('2026-11-06T11:00:00Z'))).toBe(0);
    expect(writes('commitment_notifications', 'insert')).toHaveLength(0);
  });

  it('does not queue again for a development the person already reassessed', async () => {
    db.commitment_reassessments = { one: { id: 'r1' } };
    expect(await queueEventReassessments(new Date('2026-11-06T12:00:00Z'))).toBe(0);
    expect(writes('commitment_notifications', 'insert')).toHaveLength(0);
  });
});

describe('reassessCommitment', () => {
  it('records the decision and resolves the pending reassessment_ready notification', async () => {
    await reassessCommitment('u1', 'c1', { recommendation: 'continue', reason: 'Still worth it', developmentId: '00000000-0000-4000-8000-000000000001' });
    expect(writes('commitment_reassessments', 'insert')).toHaveLength(1);
    const resolved = writes('commitment_notifications', 'update')[0];
    expect(resolved.ops.find((o) => o.op === 'update')?.args[0]).toMatchObject({ status: 'delivered' });
    expect(resolved.ops.filter((o) => o.op === 'eq').map((o) => o.args)).toContainEqual(['kind', 'reassessment_ready']);
  });
});

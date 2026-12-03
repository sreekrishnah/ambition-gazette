process.env.NODE_ENV = 'test';
process.env.AUTH_SECRET = 'a'.repeat(32);
process.env.GEMINI_API_KEY = 'test-gemini-key';
process.env.SUPABASE_URL = 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';

import { beforeEach, describe, expect, it, vi } from 'vitest';

// Recording Supabase stand-in. `migrated` false behaves like a database where migration 015 has not run: any query touching `expectation` errors.
const calls: Array<{ table: string; op: string; args: unknown[] }> = [];
let migrated = true;
vi.mock('../src/lib/supabase', () => {
  const builder = (table: string, ops: Array<{ op: string; args: unknown[] }> = []): unknown => new Proxy({}, {
    get: (_t, op: string) => {
      if (op === 'then') {
        return (res: (v: unknown) => void) => {
          const touchesExpectation = ops.some((o) => (o.op === 'select' && String(o.args[0]).includes('expectation')) || ((o.op === 'update' || o.op === 'insert') && o.args[0] && typeof o.args[0] === 'object' && 'expectation' in (o.args[0] as object)));
          if (!migrated && touchesExpectation) return res({ data: null, error: { message: 'column "expectation" does not exist' } });
          if (table === 'commitment_updates' && ops[0]?.op === 'select') {
            return res({ data: touchesExpectation ? [{ id: 'u1', expectation: 'met' }, { id: 'u2', expectation: 'not_met' }] : [{ id: 'u1', commitment_id: 'c1', kind: 'completed', note: 'done', blocker: null, next_step: null, review_at: null, created_at: 't' }], error: null });
          }
          return res({ data: [], error: null });
        };
      }
      return (...args: unknown[]) => { calls.push({ table, op, args }); return builder(table, [...ops, { op, args }]); };
    },
  });
  return {
    supabase: { from: (t: string) => builder(t) },
    unwrap: (_l: string, r: { data: unknown }) => r.data,
    unwrapMaybe: (_l: string, r: { data: unknown }) => r.data,
    unwrapVoid: (l: string, r: { error: { message: string } | null }) => { if (r.error) throw new Error(`${l}: ${r.error.message}`); },
  };
});

import { updateAction } from '../src/services/actionStore';
import { getExecutionProfile, listCommitments, UpdateCommitmentSchema } from '../src/services/commitments';
import { outcomesFor } from '../src/services/actionLoop';
import { outcomesPromptSection } from '../src/ai/tasks';

import { closeRelate, initRelate } from '../src/lib/relate';
import { writeAction } from '../src/services/actionNodes';
import { ensureGraphSchema } from '../src/services/graphRetrieval';

const ACTION = { id: 'c1', ambition_id: 'a1', assumption_id: 'x', development_id: null, title: 'Ask two installers', expected_outcome: 'Know the margin', priority: 'high', status: 'in_progress', review_at: null, due_at: null, created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z', version: 1 };
function seedAction() { closeRelate(); const relate = initRelate({ dbPath: ':memory:' }); ensureGraphSchema(relate); relate.transaction((tx) => { writeAction(tx, ACTION, 'u1'); return null; }); }

beforeEach(() => { calls.length = 0; migrated = true; seedAction(); });

describe('expectation: sealed prediction scored when the action is completed', () => {
  it('validates the answer', () => {
    expect(UpdateCommitmentSchema.safeParse({ kind: 'completed', note: 'done', expectation: 'partly' }).success).toBe(true);
    expect(UpdateCommitmentSchema.safeParse({ kind: 'completed', note: 'done', expectation: 'yes' }).success).toBe(false);
  });

  it('is written in the original log insert, and the append-only history is never updated', async () => {
    await updateAction('u1', 'c1', { kind: 'completed', note: 'done', expectation: 'met' });
    const inserts = calls.filter((c) => c.table === 'commitment_updates' && c.op === 'insert');
    expect(inserts).toHaveLength(1);
    expect(inserts[0].args[0]).toMatchObject({ kind: 'completed', expectation: 'met' });
    // A database trigger (migration 012) rejects any UPDATE of commitment_updates, so an update here would silently lose the answer.
    expect(calls.some((c) => c.table === 'commitment_updates' && c.op === 'update')).toBe(false);
  });

  it('completing still works before migration 015: the insert is repeated without the expectation', async () => {
    migrated = false;
    await expect(updateAction('u1', 'c1', { kind: 'completed', note: 'done', expectation: 'met' })).resolves.toMatchObject({ id: 'c1' });
    const inserts = calls.filter((c) => c.table === 'commitment_updates' && c.op === 'insert');
    expect(inserts).toHaveLength(2);
    expect(inserts[0].args[0]).toHaveProperty('expectation');
    expect(inserts[1].args[0]).not.toHaveProperty('expectation');
  });

  it('listing and the profile still work before migration 015, with no expectations', async () => {
    migrated = false;
    expect((await listCommitments('u1')).commitments[0].updates[0]).toMatchObject({ kind: 'completed', expectation: null });
    expect((await getExecutionProfile('u1')).totals).toMatchObject({ expectationMet: 0, calibration: null });
  });

  it('is returned per update and counted in the profile', async () => {
    expect((await listCommitments('u1')).commitments[0].updates[0].expectation).toBe('met');
    expect((await getExecutionProfile('u1')).totals).toMatchObject({ expectationMet: 1, expectationPartly: 0, expectationNotMet: 1, calibration: 50 });
  });
});

describe('expectation reaches the advisor prompt', () => {
  const done = { id: 'c1', assumptionId: 'x', title: 'Ask two installers', status: 'completed', expectedOutcome: 'Know the margin', resolutionReason: 'Margins fall 4%', resolvedAt: '2026-11-26T10:00:00.000Z', updatedAt: '', updates: [{ kind: 'completed', note: 'n', blocker: null, expectation: 'not_met' }] } as never;

  it('outcomesFor carries what was expected and how it turned out', () => {
    expect(outcomesFor([done], 'x')[0]).toMatchObject({ expected: 'Know the margin', expectation: 'not_met' });
  });

  it('the prompt section states both, and is empty without outcomes', () => {
    const section = outcomesPromptSection(outcomesFor([done], 'x'));
    expect(section).toContain('Know the margin');
    expect(section).toContain('"turned_out":"not met"');
    expect(outcomesPromptSection([])).toBe('');
    expect(outcomesPromptSection(undefined)).toBe('');
  });
});

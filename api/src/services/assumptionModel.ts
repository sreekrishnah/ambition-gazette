// What an assumption is: its schemas, shape, the signal shape and the key that invalidates cached assessments. Storage is in assumptions.ts (Relate).
import crypto from 'crypto';
import { z } from 'zod';
import { Signal, SignalEffect, StoredStatus } from '../domain/beliefs';

export const MAX_ASSUMPTIONS_PER_AMBITION = 8;

export const AssumptionCreateSchema = z.object({ statement: z.string().trim().min(5).max(300) });
export const AssumptionPatchSchema = z
  .object({ statement: z.string().trim().min(5).max(300), status: z.literal('holding') })
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: 'At least one field is required' });

export interface AssumptionRow {
  id: string;
  ambition_id: string;
  statement: string;
  status: StoredStatus;
  challenged_by_development_id: string | null;
  challenged_at: string | null;
  challenge_reason: string | null;
  decided_at: string | null;
  created_at: string;
  updated_at: string;
}

/** Changes whenever the set or wording of assumptions changes, so cached assessments are redone. */
export function assumptionsKey(assumptions: Array<{ id: string; statement: string }>): string {
  const text = assumptions.map((a) => `${a.id}:${a.statement}`).sort().join('|');
  return crypto.createHash('sha1').update(text).digest('hex').slice(0, 12);
}

export type Decision = 'keep' | 'dismiss' | 'change_plan';
export const DecisionSchema = z.object({ decision: z.enum(['keep', 'dismiss', 'change_plan']) });

export interface SignalInput {
  developmentId: string;
  effect: SignalEffect;
  reason: string;
  reconsider: string | null;
  confidence: number;
  publisherCount: number;
  occurredAt: string;
}

interface SignalRow {
  development_id: string;
  effect: SignalEffect;
  reason: string;
  confidence: number;
  publisher_count: number;
  occurred_at: string;
  created_at: string;
}

export function toSignal(row: Pick<SignalRow, 'development_id' | 'effect' | 'publisher_count' | 'created_at'>): Signal {
  return { developmentId: row.development_id, effect: row.effect, recordedAt: row.created_at, publisherCount: row.publisher_count };
}

import crypto from 'crypto';
import { AppError } from '../lib/errors';
import { createLogger } from '../lib/logger';
import { getRelate } from '../lib/relate';
import type { Tx } from './graphSync';

const log = createLogger('backing');

/**
 * The one mechanism by which Relate-first data reaches Supabase.
 *
 * A Relate-first write changes the graph and appends a record to an outbox in the SAME Relate transaction, so a change can
 * never exist without its backing record. `flushBacking` then replays records to Supabase through a handler registered for
 * the record's entity, in order per key (one action, one assumption). Handlers must be safe to repeat: they check whether
 * Supabase already has the change. A transient failure (anything that is not a 4xx AppError) leaves the record queued; a
 * rejection parks it as `failed`, marks the node `conflict` and holds that key's later records until a person looks.
 */

export interface BackingOp { id: string; userId: string; entity: string; key: string; nodeId: string; kind: string; payload: unknown; baseVersion: number; attempts: number }
export type BackingHandler = (op: BackingOp) => Promise<void>;
export interface FlushResult { flushed: number; failed: number; pending: number }

const handlers = new Map<string, BackingHandler>();
export const registerBacking = (entity: string, handler: BackingHandler): void => { handlers.set(entity, handler); };

let seq = 0;
const nextSeq = () => Date.now() * 1000 + (seq++ % 1000);

/** Call inside the same Relate transaction as the graph change. `key` orders records (all records for one action share a key); `nodeId` is the node whose `backing` flag reports the result. */
export function enqueue(tx: Tx, op: { userId: string; entity: string; key: string; nodeId: string; kind: string; payload: unknown; baseVersion?: number }): void {
  tx.query(
    `CREATE (:Outbox {id: $id, seq: $seq, userId: $uid, entity: $entity, key: $key, nodeId: $node, kind: $kind, payload: $payload, baseVersion: $base, state: 'pending', attempts: 0, error: '', createdAt: $now})`,
    { id: crypto.randomUUID(), seq: nextSeq(), uid: op.userId, entity: op.entity, key: op.key, node: op.nodeId, kind: op.kind, payload: JSON.stringify(op.payload ?? {}), base: op.baseVersion ?? 0, now: new Date().toISOString() }
  );
}

async function run(userId?: string): Promise<FlushResult> {
  const relate = getRelate();
  const ops = relate.query<BackingOp & { payload: string }>(
    `MATCH (o:Outbox) WHERE o.state = 'pending' ${userId ? 'AND o.userId = $uid' : ''}
     RETURN o.id AS id, o.userId AS userId, o.entity AS entity, o.key AS key, o.nodeId AS nodeId, o.kind AS kind, o.payload AS payload, o.baseVersion AS baseVersion, o.attempts AS attempts
     ORDER BY o.seq`,
    userId ? { uid: userId } : undefined
  );
  // A key whose earlier record was rejected waits for a person: later records must not jump ahead of it.
  const held = new Set(relate.query<{ k: string }>("MATCH (o:Outbox) WHERE o.state = 'failed' RETURN DISTINCT o.key AS k").map((r) => r.k));
  const touched = new Map<string, string>();
  let flushed = 0, failed = 0;
  for (const op of ops) {
    if (held.has(op.key)) continue;
    touched.set(op.key, op.nodeId);
    try {
      const handler = handlers.get(op.entity);
      if (!handler) throw new Error(`no backing handler registered for "${op.entity}"`);
      await handler({ ...op, payload: JSON.parse(op.payload) as unknown, baseVersion: Number(op.baseVersion), attempts: Number(op.attempts) });
      relate.executeWrite('MATCH (o:Outbox {id: $id}) DELETE o', { id: op.id });
      flushed += 1;
    } catch (err) {
      held.add(op.key);
      const message = err instanceof Error ? err.message : String(err);
      if (err instanceof AppError && err.status < 500) {
        failed += 1;
        relate.executeWrite(`MATCH (o:Outbox {id: $id}) SET o.state = 'failed', o.error = $e`, { id: op.id, e: message.slice(0, 300) });
        if (op.nodeId) relate.executeWrite(`MATCH (n {id: $n}) SET n.backing = 'conflict'`, { n: op.nodeId });
        log.error('change rejected by the backing store', { entity: op.entity, key: op.key, message });
      } else {
        relate.executeWrite('MATCH (o:Outbox {id: $id}) SET o.attempts = $n, o.error = $e', { id: op.id, n: Number(op.attempts) + 1, e: message.slice(0, 300) });
        log.warn('backing store unavailable; change stays queued', { entity: op.entity, key: op.key, message });
      }
    }
  }
  for (const [key, nodeId] of touched) {
    if (!nodeId) continue;
    const left = relate.query<{ n: number }>(`MATCH (o:Outbox {key: $k}) WHERE o.state IN ['pending', 'failed'] RETURN count(o) AS n`, { k: key })[0];
    if (Number(left?.n ?? 0) === 0) relate.executeWrite(`MATCH (n {id: $n}) SET n.backing = 'synced'`, { n: nodeId });
  }
  const pending = Number(relate.query<{ n: number }>(`MATCH (o:Outbox) WHERE o.state = 'pending' RETURN count(o) AS n`)[0]?.n ?? 0);
  return { flushed, failed, pending };
}

// One flush at a time in this process: the immediate flush after a write and the one-minute timer must not replay the same record twice.
let chain: Promise<unknown> = Promise.resolve();
export function flushBacking(userId?: string): Promise<FlushResult> {
  const next = chain.then(() => run(userId), () => run(userId));
  chain = next.catch(() => undefined);
  return next;
}

/** How many of a user's changes are waiting for Supabase, and how many it rejected. */
export function backingStatus(userId: string): { pending: number; conflict: number } {
  const rows = getRelate().query<{ state: string; n: number }>(`MATCH (o:Outbox {userId: $uid}) RETURN o.state AS state, count(o) AS n`, { uid: userId });
  const n = (s: string) => Number(rows.find((r) => r.state === s)?.n ?? 0);
  return { pending: n('pending'), conflict: n('failed') };
}

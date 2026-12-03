import crypto from 'crypto';
import { MemoryRow } from '../domain/types';
import { EMBEDDING_DIMENSIONS } from '../config/env';
import { getRelate, RelateService } from '../lib/relate';
import { liveFounderId } from './graphSync';
import { MEMORY_INDEX } from './graphRetrieval';

/**
 * What the system remembers about a person, kept in Relate:
 *
 *   (Founder)-[:REMEMBERS]->(Memory)-[:CHANGED]->(MemoryEvent)
 *
 * Interests, suppressions and identity facts are Memory nodes. Topics that are meaning rather than an id carry an embedding, so "is this
 * development like something they asked about" is a vector search inside the graph. Callers get the same row shape they always had.
 */

export type MemoryFields = Partial<Pick<MemoryRow, 'content' | 'strength' | 'confidence' | 'source' | 'valid_until' | 'structured_value' | 'priority'>> & { embedding?: number[] };

export interface MemoryMatch extends MemoryRow {
  similarity: number;
}

type Row = Record<string, unknown>;
const text = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);
const num = (v: unknown): number | null => (typeof v === 'number' ? v : null);

function toRow(p: Row): MemoryRow {
  let structured: Record<string, unknown> | null = null;
  if (typeof p.structured === 'string' && p.structured) {
    try {
      structured = JSON.parse(p.structured) as Record<string, unknown>;
    } catch {
      structured = null;
    }
  }
  return {
    id: String(p.id),
    user_id: String(p.userId),
    memory_type: p.type as MemoryRow['memory_type'],
    topic: text(p.topic),
    content: String(p.content ?? ''),
    strength: num(p.strength),
    confidence: num(p.confidence),
    source: text(p.source) as MemoryRow['source'],
    valid_until: text(p.validUntil),
    status: p.status === 'archived' ? 'archived' : 'active',
    structured_value: structured,
    priority: num(p.priority),
    created_at: String(p.createdAt ?? ''),
    updated_at: String(p.updatedAt ?? ''),
  };
}

const toParams = (fields: MemoryFields, now: string): Row => ({
  content: fields.content ?? '',
  strength: fields.strength ?? null,
  confidence: fields.confidence ?? null,
  source: fields.source ?? '',
  validUntil: fields.valid_until ?? '',
  structured: fields.structured_value ? JSON.stringify(fields.structured_value) : '',
  priority: fields.priority ?? null,
  now,
});

const SET_FIELDS =
  'm.content = $content, m.strength = $strength, m.confidence = $confidence, m.source = $source, m.validUntil = $validUntil, m.structured = $structured, m.priority = $priority, m.updatedAt = $now';

export function createMemoryStore(relate: () => RelateService = getRelate) {
  const read = <T = Row>(cypher: string, params: Row): T[] => relate().query<T>(cypher, params as never);
  const one = (userId: string, id: string): MemoryRow | null => {
    const p = read<{ p: Row }>('MATCH (:Founder {id: $fid})-[:REMEMBERS]->(m:Memory {id: $id}) RETURN properties(m) AS p', { fid: liveFounderId(userId), id })[0]?.p;
    return p ? toRow(p) : null;
  };

  return {
    /** The one active memory for (person, type, topic), if any. */
    find(userId: string, type: string, topic: string): MemoryRow | null {
      const p = read<{ p: Row }>(
        `MATCH (:Founder {id: $fid})-[:REMEMBERS]->(m:Memory {type: $type, topic: $topic, status: 'active'}) RETURN properties(m) AS p`,
        { fid: liveFounderId(userId), type, topic },
      )[0]?.p;
      return p ? toRow(p) : null;
    },

    insert(userId: string, type: string, topic: string, fields: MemoryFields): MemoryRow {
      if (fields.embedding && fields.embedding.length !== EMBEDDING_DIMENSIONS) throw new Error(`Memory embedding has ${fields.embedding.length} dimensions, expected ${EMBEDDING_DIMENSIONS}`);
      const id = crypto.randomUUID();
      const fid = liveFounderId(userId);
      const now = new Date().toISOString();
      relate().transaction((tx) => {
        tx.query(`MERGE (f:Founder {id: $fid}) ON CREATE SET f.ownerUserId = $uid, f.name = 'You'`, { fid, uid: userId });
        tx.query(
          `MATCH (f:Founder {id: $fid})
           CREATE (f)-[:REMEMBERS]->(m:Memory {id: $id, userId: $uid, type: $type, topic: $topic, status: 'active', createdAt: $now})
           SET ${SET_FIELDS}`,
          { fid, id, uid: userId, type, topic, ...toParams(fields, now) },
        );
        if (fields.embedding) tx.query(`MATCH (m:Memory {id: $id}) SET m.embedding = vector($v, ${EMBEDDING_DIMENSIONS}, FLOAT32)`, { id, v: fields.embedding });
        return null;
      });
      return one(userId, id)!;
    },

    update(userId: string, id: string, fields: MemoryFields): MemoryRow | null {
      if (!one(userId, id)) return null;
      const now = new Date().toISOString();
      relate().transaction((tx) => {
        tx.query(`MATCH (:Founder {id: $fid})-[:REMEMBERS]->(m:Memory {id: $id}) SET ${SET_FIELDS}`, { fid: liveFounderId(userId), id, ...toParams(fields, now) });
        if (fields.embedding) tx.query(`MATCH (m:Memory {id: $id}) SET m.embedding = vector($v, ${EMBEDDING_DIMENSIONS}, FLOAT32)`, { id, v: fields.embedding });
        return null;
      });
      return one(userId, id);
    },

    /** A person's memories, newest first, optionally of some types. */
    list(userId: string, types?: string[]): MemoryRow[] {
      return read<{ p: Row }>(
        `MATCH (:Founder {id: $fid})-[:REMEMBERS]->(m:Memory) ${types?.length ? 'WHERE m.type IN $types' : ''} RETURN properties(m) AS p ORDER BY m.createdAt DESC`,
        { fid: liveFounderId(userId), types: types ?? [] },
      ).map((r) => toRow(r.p));
    },

    setStatus(userId: string, id: string, status: 'active' | 'archived'): MemoryRow | null {
      if (!one(userId, id)) return null;
      relate().executeWrite('MATCH (:Founder {id: $fid})-[:REMEMBERS]->(m:Memory {id: $id}) SET m.status = $status, m.updatedAt = $now', {
        fid: liveFounderId(userId), id, status, now: new Date().toISOString(),
      } as never);
      return one(userId, id);
    },

    remove(userId: string, id: string): boolean {
      if (!one(userId, id)) return false;
      relate().transaction((tx) => {
        tx.query('MATCH (:Founder {id: $fid})-[:REMEMBERS]->(m:Memory {id: $id})-[:CHANGED]->(e:MemoryEvent) DETACH DELETE e', { fid: liveFounderId(userId), id });
        tx.query('MATCH (:Founder {id: $fid})-[:REMEMBERS]->(m:Memory {id: $id}) DETACH DELETE m', { fid: liveFounderId(userId), id });
        return null;
      });
      return true;
    },

    /** Archives every active memory whose time has passed, for all people. Returns how many. */
    expire(): number {
      const now = new Date().toISOString();
      const n = Number(read<{ n: number }>("MATCH (m:Memory {status: 'active'}) WHERE m.validUntil <> '' AND m.validUntil < $now RETURN count(m) AS n", { now })[0]?.n ?? 0);
      if (n > 0) relate().executeWrite("MATCH (m:Memory {status: 'active'}) WHERE m.validUntil <> '' AND m.validUntil < $now SET m.status = 'archived', m.updatedAt = $now", { now } as never);
      return n;
    },

    /** The history of one memory: what changed, from what to what, and who said so. */
    addEvent(userId: string, memoryId: string, event: { type: string; oldValue: string | null; newValue: string | null; source: string }): void {
      relate().executeWrite(
        `MATCH (:Founder {id: $fid})-[:REMEMBERS]->(m:Memory {id: $id})
         CREATE (m)-[:CHANGED]->(:MemoryEvent {id: $eid, type: $type, oldValue: $old, newValue: $new, source: $source, createdAt: $now})`,
        { fid: liveFounderId(userId), id: memoryId, eid: crypto.randomUUID(), type: event.type, old: event.oldValue ?? '', new: event.newValue ?? '', source: event.source, now: new Date().toISOString() } as never,
      );
    },

    /** This person's active, unexpired memories closest to a vector, by Relate's vector index (plain cosine). */
    match(userId: string, vector: number[], limit: number): MemoryMatch[] {
      if (vector.length !== EMBEDDING_DIMENSIONS) throw new Error(`Memory query has ${vector.length} dimensions, expected ${EMBEDDING_DIMENSIONS}`);
      const now = new Date().toISOString();
      const total = Number(read<{ n: number }>('MATCH (m:Memory) RETURN count(m) AS n', {})[0]?.n ?? 0);
      for (let k = Math.max(limit * 8, 32); ; k *= 4) {
        const rows = read<{ p: Row; score: number }>(
          `CALL db.index.vector.queryNodes('${MEMORY_INDEX}', $k, $v) YIELD node, score
           WHERE node.userId = $uid AND node.status = 'active' AND (node.validUntil = '' OR node.validUntil > $now)
           RETURN properties(node) AS p, score ORDER BY score DESC LIMIT $limit`,
          { k, v: vector, uid: userId, now, limit },
        ).map((r) => ({ ...toRow(r.p), similarity: 2 * Number(r.score) - 1 }));
        if (rows.length >= limit || k >= total) return rows;
      }
    },
  };
}

export type MemoryStore = ReturnType<typeof createMemoryStore>;
export const memoryStore: MemoryStore = createMemoryStore();

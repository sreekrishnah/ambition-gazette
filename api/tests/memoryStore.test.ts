process.env.NODE_ENV = 'test';
process.env.AUTH_SECRET = 'a'.repeat(32);
process.env.GEMINI_API_KEY = 'test-gemini-key';
process.env.SUPABASE_URL = 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';

import { beforeEach, describe, expect, it } from 'vitest';
import { closeRelate, initRelate, RelateService } from '../src/lib/relate';
import { EMBEDDING_DIMENSIONS, ensureGraphSchema } from '../src/services/graphRetrieval';
import { createMemoryStore, MemoryStore } from '../src/services/memoryStore';

const USER = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const axis = (i: number): number[] => Array.from({ length: EMBEDDING_DIMENSIONS }, (_, k) => (k === i ? 1 : 0));

describe('memory store (what the system remembers lives in the graph)', () => {
  let relate: RelateService;
  let store: MemoryStore;
  beforeEach(() => {
    closeRelate();
    relate = initRelate({ dbPath: ':memory:' });
    ensureGraphSchema(relate);
    store = createMemoryStore(() => relate);
  });

  it('inserts, finds the active one by topic, and updates in place', () => {
    const row = store.insert(USER, 'interest', 'solar', { content: 'solar', strength: 0.8, source: 'explicit', embedding: axis(0) });
    expect(store.find(USER, 'interest', 'solar')).toMatchObject({ id: row.id, strength: 0.8, status: 'active', topic: 'solar' });
    expect(store.find(OTHER, 'interest', 'solar')).toBeNull();
    const next = store.update(USER, row.id, { content: 'solar power', strength: 0.4 });
    expect(next).toMatchObject({ id: row.id, content: 'solar power', strength: 0.4 });
    expect(store.update(OTHER, row.id, { content: 'x' })).toBeNull();
  });

  it('archives, lists by type newest first, and deletes with its history', () => {
    const a = store.insert(USER, 'interest', 'a', { content: 'a' });
    const b = store.insert(USER, 'suppression', 'b', { content: 'b', structured_value: { k: 1 } });
    store.addEvent(USER, a.id, { type: 'CREATE', oldValue: null, newValue: 'a', source: 'explicit' });
    expect(store.list(USER, ['suppression']).map((r) => r.id)).toEqual([b.id]);
    expect(store.list(USER)[0].structured_value ?? store.list(USER)[1].structured_value).toEqual({ k: 1 });
    expect(store.setStatus(USER, a.id, 'archived')?.status).toBe('archived');
    expect(store.find(USER, 'interest', 'a')).toBeNull();
    expect(store.remove(USER, a.id)).toBe(true);
    expect(store.remove(USER, a.id)).toBe(false);
    expect(relate.query('MATCH (e:MemoryEvent) RETURN count(e) AS n')).toEqual([{ n: 0 }]);
  });

  it('archives expired memory only', () => {
    store.insert(USER, 'temporary_interest', 'old', { valid_until: '2020-01-01T00:00:00.000Z' });
    store.insert(USER, 'temporary_interest', 'new', { valid_until: '2099-01-01T00:00:00.000Z' });
    expect(store.expire()).toBe(1);
    expect(store.list(USER).map((r) => [r.topic, r.status]).sort()).toEqual([['new', 'active'], ['old', 'archived']]);
  });

  it('matches by the vector index, for this person, active and unexpired, with plain cosine', () => {
    store.insert(USER, 'interest', 'solar', { embedding: axis(2) });
    store.insert(USER, 'interest', 'wind', { embedding: axis(3) });
    const gone = store.insert(USER, 'interest', 'gone', { embedding: axis(2) });
    store.setStatus(USER, gone.id, 'archived');
    store.insert(USER, 'temporary_interest', 'stale', { embedding: axis(2), valid_until: '2020-01-01T00:00:00.000Z' });
    store.insert(OTHER, 'interest', 'theirs', { embedding: axis(2) });
    const hits = store.match(USER, axis(2), 5);
    expect(hits.map((h) => h.topic)).toEqual(['solar', 'wind']);
    expect(hits[0].similarity).toBeCloseTo(1, 3);
    expect(hits[1].similarity).toBeCloseTo(0, 3);
  });

  it('refuses a vector of the wrong size', () => {
    expect(() => store.insert(USER, 'interest', 't', { embedding: [1, 2] })).toThrow(/dimensions/);
    expect(() => store.match(USER, [1], 3)).toThrow(/dimensions/);
  });
});

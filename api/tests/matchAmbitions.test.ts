process.env.NODE_ENV = 'test';
process.env.AUTH_SECRET = 'a'.repeat(32);
process.env.GEMINI_API_KEY = 'test-gemini-key';
process.env.SUPABASE_URL = 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';

import { beforeEach, describe, expect, it } from 'vitest';
import { closeRelate, initRelate, RelateService } from '../src/lib/relate';
import { EMBEDDING_DIMENSIONS, ensureGraphSchema, matchAmbitions } from '../src/services/graphRetrieval';
import { seedAmbitions, type SeedAmbition } from './fixtures/seedUser';

const axis = (i: number): number[] => Array.from({ length: EMBEDDING_DIMENSIONS }, (_, k) => (k === i ? 1 : 0));
const tilt = (i: number, j: number, w: number): number[] => axis(i).map((x, k) => (k === j ? w : x));

describe('matchAmbitions (Relate vector index, per person)', () => {
  let relate: RelateService;
  beforeEach(() => {
    closeRelate();
    relate = initRelate({ dbPath: ':memory:' });
    ensureGraphSchema(relate);
  });

  const put = (user: string, rows: SeedAmbition[]) => seedAmbitions(relate, user, rows);

  it('returns only this person\'s active, unexpired ambitions, closest first, in plain cosine', () => {
    put('a', [
      { id: 'mine', title: 'mine', horizon: null, priority: 1, embedding: axis(0) },
      { id: 'near', title: 'near', horizon: null, priority: 2, embedding: tilt(0, 1, 1) },
      { id: 'paused', title: 'paused', horizon: null, status: 'paused', embedding: axis(0) },
      { id: 'expired', title: 'expired', horizon: null, expires_at: '2020-01-01T00:00:00Z', embedding: axis(0) },
    ]);
    put('b', [{ id: 'theirs', title: 'theirs', horizon: null, embedding: axis(0) }]);
    const hits = matchAmbitions(relate, 'a', axis(0), 5);
    expect(hits.map((h) => h.title)).toEqual(['mine', 'near']);
    expect(hits[0]).toMatchObject({ id: 'mine', priority: 1 });
    expect(hits[0].similarity).toBeCloseTo(1, 3);
    expect(hits[1].similarity).toBeCloseTo(1 / Math.SQRT2, 2);
  });

  it('widens the search when other people\'s ambitions crowd the nearest results', () => {
    put('b', Array.from({ length: 40 }, (_, i) => ({ id: `b${i}`, title: `b${i}`, horizon: null, embedding: tilt(0, i + 1, 0.01) })));
    put('a', [{ id: 'far', title: 'far', horizon: null, embedding: axis(7) }]);
    expect(matchAmbitions(relate, 'a', axis(0), 1).map((h) => h.title)).toEqual(['far']);
  });

  it('rejects a vector of the wrong size', () => {
    expect(() => matchAmbitions(relate, 'a', [1, 2], 1)).toThrow(/dimensions/);
  });
});

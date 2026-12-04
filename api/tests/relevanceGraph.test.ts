process.env.NODE_ENV = 'test';
process.env.AUTH_SECRET = 'a'.repeat(32);
process.env.GEMINI_API_KEY = 'test-gemini-key';
process.env.SUPABASE_URL = 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';

import { beforeEach, describe, expect, it } from 'vitest';
import { closeRelate, initRelate, RelateService } from '../src/lib/relate';
import { EMBEDDING_DIMENSIONS, ensureGraphSchema, setEmbedding } from '../src/services/graphRetrieval';
import { createMemoryStore, MemoryStore } from '../src/services/memoryStore';
import { readGate, StandingQuery } from '../src/services/relevanceGraph';

const USER = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';

describe('relevance ladder resolved in the graph', () => {
  let relate: RelateService;
  let store: MemoryStore;
  const query = (extra: Partial<StandingQuery> = {}): StandingQuery => ({
    userId: USER,
    storyId: 's1',
    developmentId: 'd1',
    haystack: 'solar subsidy narrowed for commercial users',
    publishers: ['example.com'],
    similarities: [],
    now: new Date(),
    ...extra,
  });
  const standing = (extra: Partial<StandingQuery> = {}) => readGate(relate, query(extra));

  beforeEach(() => {
    closeRelate();
    relate = initRelate({ dbPath: ':memory:' });
    ensureGraphSchema(relate);
    relate.executeWrite("MERGE (:Development {id: 'dev_d1'})");
    setEmbedding(relate, 'Development', 'dev_d1', Array.from({ length: EMBEDDING_DIMENSIONS }, (_, i) => (i === 0 ? 1 : 0)));
    store = createMemoryStore(() => relate);
  });

  it('matches a followed topic by the words in the text', () => {
    store.insert(USER, 'interest', 'solar subsidy', { content: 'solar subsidy', source: 'explicit' });
    const result = standing();
    expect(result.followedBy).toMatchObject({ topic: 'solar subsidy', rule: 2 });
    expect(result.suppressedBy).toBeNull();
  });

  it('ignores interests that were only inferred, topics too short to match, and other people', () => {
    store.insert(USER, 'interest', 'solar subsidy', { content: 'x', source: 'inferred' });
    store.insert(USER, 'interest', 'sol', { content: 'x', source: 'explicit' });
    store.insert(OTHER, 'suppression', 'solar subsidy', { content: 'x', source: 'explicit' });
    expect(standing().hits).toHaveLength(0);
  });

  it('lets an explicit rejection beat a follow of the same rank, and names the memory to reverse', () => {
    store.insert(USER, 'interest', 'solar subsidy', { content: 'a', source: 'explicit' });
    const rejection = store.insert(USER, 'suppression', 'commercial users', { content: 'b', source: 'explicit' });
    const result = standing();
    expect(result.suppressedBy?.id).toBe(rejection.id);
    expect(result.followedBy).toMatchObject({ rule: 2 });
  });

  it('lets a temporary follow (rank 1) beat a lasting rejection (rank 2)', () => {
    store.insert(USER, 'suppression', 'solar subsidy', { content: 'a', source: 'explicit' });
    store.insert(USER, 'temporary_interest', 'subsidy narrowed', { content: 'b', source: 'explicit', valid_until: '2099-01-01T00:00:00.000Z' });
    const result = standing();
    expect(result.suppressedBy).toBeNull();
    expect(result.followedBy).toMatchObject({ rule: 1 });
  });

  it('skips expired temporary memory', () => {
    store.insert(USER, 'temporary_suppression', 'solar subsidy', { content: 'a', source: 'explicit', valid_until: '2000-01-01T00:00:00.000Z' });
    expect(standing().hits).toHaveLength(0);
  });

  it('matches by story id, development id and source domain', () => {
    store.insert(USER, 'suppression', 'story:s1', { content: 'a' });
    expect(standing().suppressedBy?.topic).toBe('story:s1');
    expect(standing({ storyId: 's2' }).hits).toHaveLength(0);
    store.insert(USER, 'suppression', 'source:example.com', { content: 'b' });
    expect(standing({ storyId: 's2' }).suppressedBy?.topic).toBe('source:example.com');
    expect(standing({ storyId: 's2', publishers: ['example.com', 'other.org'] }).hits).toHaveLength(0);
  });

  it('matches a topic by meaning when the vector index reports enough similarity', () => {
    const row = store.insert(USER, 'interest', 'clean power policy', { content: 'x', source: 'explicit' });
    expect(standing({ haystack: 'unrelated text' }).hits).toHaveLength(0);
    expect(standing({ haystack: 'unrelated text', similarities: [{ id: row.id, similarity: 0.7 }] }).followedBy?.id).toBe(row.id);
    expect(standing({ haystack: 'unrelated text', similarities: [{ id: row.id, similarity: 0.5 }] }).hits).toHaveLength(0);
  });

  it('names the route in the same statement: tracked, follow, suppressed or none (no embedding path in an empty store)', () => {
    expect(standing().route).toBe('none');
    store.insert(USER, 'interest', 'solar subsidy', { content: 'a', source: 'explicit' });
    expect(standing().route).toBe('follow');
    store.insert(USER, 'suppression', 'commercial users', { content: 'b', source: 'explicit' });
    expect(standing().route).toBe('suppressed');
  });

  it('lets a close active ambition of this person through, and ignores a far one or another person\'s', () => {
    const at = (i: number) => Array.from({ length: EMBEDDING_DIMENSIONS }, (_, j) => (j === i ? 1 : 0));
    const ambition = (id: string, owner: string, status: string, axis: number) => {
      relate.executeWrite("MERGE (a:Ambition {id: $id}) SET a.ownerUserId = $owner, a.status = $status, a.expiresAt = ''", { id, owner, status });
      setEmbedding(relate, 'Ambition', id, at(axis));
    };
    ambition('amb_far', USER, 'active', 5);
    ambition('amb_other', OTHER, 'active', 0);
    ambition('amb_paused', USER, 'paused', 0);
    expect(standing().route).toBe('none');
    ambition('amb_near', USER, 'active', 0);
    const gate = standing();
    expect(gate.close).toEqual(['amb_near']);
    expect(gate.route).toBe('ambition');
  });

  it('knows a tracked story', () => {
    relate.executeWrite(`MERGE (f:Founder {id: $fid}) MERGE (s:Story {id: 'story_s1'}) MERGE (f)-[:TRACKS]->(s)`, { fid: `founder_${USER}` });
    expect(standing().tracked).toBe(true);
    expect(standing({ storyId: 's2' }).tracked).toBe(false);
  });
});

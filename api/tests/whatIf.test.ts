process.env.NODE_ENV = 'test';
process.env.AUTH_SECRET = 'a'.repeat(32);
process.env.GEMINI_API_KEY = 'test-gemini-key';
process.env.SUPABASE_URL = 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeRelate, initRelate, RelateService } from '../src/lib/relate';
import { ensureGraphSchema, EMBEDDING_DIMENSIONS } from '../src/services/graphRetrieval';
import { liveFounderId } from '../src/services/graphSync';
import { writeUserGraph, type SyncInput } from './fixtures/seedUser';
import { actionsByAssumption } from '../src/services/graphActions';
import { previewAccept, rolledBack } from '../src/services/whatIf';

const USER = '11111111-1111-4111-8111-111111111111';
const FID = liveFounderId(USER);
const vec = (n: number) => new Array(EMBEDDING_DIMENSIONS).fill(0).map((_, i) => (i === n ? 1 : 0));
const input: SyncInput = {
  userId: USER, name: 'Asha',
  ambitions: [{ id: 'a1', title: 'Solar business', horizon: '3 years' }],
  assumptions: [{ id: 's1', ambition_id: 'a1', statement: 'Net metering continues', status: 'holding' }],
  signals: [{ assumption_id: 's1', development_id: 'd1', effect: 'challenges', reason: 'r', confidence: 0.9, publisher_count: 1, occurred_at: '2026-11-20T00:00:00Z' }],
  developments: [{ id: 'd1', story_id: 'st', headline: 'h1', occurred_at: '2026-11-20T00:00:00Z', evidence_strength: 'strong', embedding: vec(0) }],
  stories: [{ id: 'st', title: 'Story', category: 'policy' }],
  sources: [{ development_id: 'd1', url: 'https://a.test/1', publisher: 'A', published_at: '' }],
  actions: [],
};

describe('what-if: accept an action, then roll back', () => {
  let relate: RelateService;
  beforeEach(() => { closeRelate(); relate = initRelate({ dbPath: ':memory:' }); ensureGraphSchema(relate); writeUserGraph(relate, input); });
  afterEach(() => closeRelate());

  it('moves the stage from needs_action to acting', () => {
    expect(previewAccept(relate, FID, 's1')).toEqual({ ambitionId: 'a1', before: 'needs_action', after: 'acting' });
  });
  it('saves nothing: no action exists afterwards and the stage is unchanged', () => {
    previewAccept(relate, FID, 's1');
    expect(actionsByAssumption(relate, FID).size).toBe(0);
    expect(relate.query('MATCH (x:Action) RETURN x.id AS id')).toEqual([]);
    expect(previewAccept(relate, FID, 's1')!.before).toBe('needs_action');
  });
  it('an unknown assumption gives null', () => expect(previewAccept(relate, FID, 'nope')).toBeNull());
  it('rolledBack returns the callback value and still discards its writes', () => {
    const n = rolledBack(relate, (tx) => { tx.query("CREATE (:Probe {id: 'p'})"); return tx.query('MATCH (p:Probe) RETURN count(p) AS n').rows[0].n; });
    expect(n).toBe(1);
    expect(relate.query('MATCH (p:Probe) RETURN p.id AS id')).toEqual([]);
  });
});

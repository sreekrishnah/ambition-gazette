process.env.NODE_ENV = 'test';
process.env.AUTH_SECRET = 'a'.repeat(32);
process.env.GEMINI_API_KEY = 'test-gemini-key';
process.env.SUPABASE_URL = 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';

import { beforeEach, describe, expect, it } from 'vitest';
import { closeRelate, initRelate, RelateService } from '../src/lib/relate';
import { EMBEDDING_DIMENSIONS, ensureGraphSchema } from '../src/services/graphRetrieval';
import { Corpus, createCorpus } from '../src/services/corpus';
import { createTracking, Tracking } from '../src/services/tracking';

const USER = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const axis = (i: number): number[] => Array.from({ length: EMBEDDING_DIMENSIONS }, (_, k) => (k === i ? 1 : 0));

describe('tracking and feedback (what a person does to a story lives in the graph)', () => {
  let relate: RelateService;
  let corpus: Corpus;
  let tracking: Tracking;
  let story: string;
  beforeEach(() => {
    closeRelate();
    relate = initRelate({ dbPath: ':memory:' });
    ensureGraphSchema(relate);
    corpus = createCorpus(() => relate);
    tracking = createTracking(() => relate);
    story = corpus.createStory({ canonicalKey: 'k', title: 'Net metering', summary: 's', category: 'policy', geography: 'IN', entities: [], firstSeenAt: '2026-11-01T00:00:00.000Z', embedding: axis(0) }).id;
  });

  it('follows a story once, keeps its id when refreshed, and lists newest first', () => {
    const second = corpus.createStory({ canonicalKey: 'k2', title: 'Tariffs', summary: 's', category: 'policy', geography: 'IN', entities: [], firstSeenAt: '2026-11-02T00:00:00.000Z', embedding: axis(1) }).id;
    tracking.track(USER, story, { ambitionId: 'amb', lastSeenDevelopmentId: null });
    const first = tracking.get(USER, story)!;
    tracking.track(USER, story, { ambitionId: 'amb', lastSeenDevelopmentId: 'dev1' });
    expect(tracking.get(USER, story)).toMatchObject({ id: first.id, ambitionId: 'amb', lastSeenDevelopmentId: 'dev1', trackedAt: first.trackedAt });
    expect(relate.query('MATCH (:Founder)-[t:TRACKS]->(:Story) RETURN count(t) AS n')).toEqual([{ n: 1 }]);
    tracking.track(USER, second, { ambitionId: null, lastSeenDevelopmentId: null });
    expect(tracking.list(USER).map((t) => t.storyId)).toEqual([second, story]);
    expect(tracking.ids(USER)).toEqual(new Set([story, second]));
  });

  it('marks seen, unfollows, and keeps people apart', () => {
    tracking.track(USER, story, { ambitionId: null, lastSeenDevelopmentId: null });
    tracking.markSeen(USER, story, 'dev9');
    expect(tracking.get(USER, story)?.lastSeenDevelopmentId).toBe('dev9');
    expect(tracking.get(OTHER, story)).toBeNull();
    tracking.untrack(USER, story);
    expect(tracking.get(USER, story)).toBeNull();
  });

  it('refuses a story that is not in the graph', () => {
    expect(() => tracking.track(USER, 'missing', { ambitionId: null, lastSeenDevelopmentId: null })).toThrow(/not in the graph/);
    expect(() => tracking.addFeedback(USER, { storyId: 'missing', developmentId: null, reportItemId: null, type: 'track', reason: null, expiresAt: null })).toThrow(/not in the graph/);
  });

  it('records feedback as edges and reads this person\'s newest first, since a time', async () => {
    tracking.addFeedback(USER, { storyId: story, developmentId: 'dev1', reportItemId: null, type: 'not_relevant', reason: 'too general', expiresAt: null });
    await new Promise((r) => setTimeout(r, 5));
    tracking.addFeedback(USER, { storyId: story, developmentId: null, reportItemId: null, type: 'too_much', reason: null, expiresAt: '2026-12-10T00:00:00.000Z' });
    tracking.addFeedback(OTHER, { storyId: story, developmentId: null, reportItemId: null, type: 'track', reason: null, expiresAt: null });
    const rows = tracking.feedbackSince(USER, new Date('2026-01-01'), 10);
    expect(rows.map((r) => r.type)).toEqual(['too_much', 'not_relevant']);
    expect(rows[1]).toMatchObject({ developmentId: 'dev1', reason: 'too general', storyId: story });
    expect(rows[0].expiresAt).toBe('2026-12-10T00:00:00.000Z');
    expect(tracking.feedbackSince(USER, new Date('2099-01-01'), 10)).toEqual([]);
    expect(tracking.feedbackSince(USER, new Date('2026-01-01'), 1)).toHaveLength(1);
  });
});

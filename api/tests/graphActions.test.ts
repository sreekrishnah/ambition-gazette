process.env.NODE_ENV = 'test';
process.env.AUTH_SECRET = 'a'.repeat(32);
process.env.GEMINI_API_KEY = 'test-gemini-key';
process.env.SUPABASE_URL = 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeRelate, initRelate, RelateService } from '../src/lib/relate';
import { ensureGraphSchema, EMBEDDING_DIMENSIONS } from '../src/services/graphRetrieval';
import { liveFounderId, writeUserGraph, type ActionRow, type SyncInput } from '../src/services/graphSync';
import { actionProvenance, actionsByAssumption, groupProvenance, unaddressedPressure } from '../src/services/graphActions';

const USER = '11111111-1111-4111-8111-111111111111';
const FID = liveFounderId(USER);
const vec = () => new Array(EMBEDDING_DIMENSIONS).fill(0).map((_, i) => (i === 1 ? 1 : 0));

const action = (over: Partial<ActionRow> = {}): ActionRow => ({ id: 'x1', ambition_id: 'a1', assumption_id: 's1', development_id: 'd1', title: 'Ask two installers about charges', status: 'accepted', priority: 'high', due_at: '2026-11-30T00:00:00Z', review_at: '2026-11-27T00:00:00Z', created_at: '2026-11-26T00:00:00Z', ...over });
const input = (actions: ActionRow[]): SyncInput => ({
  userId: USER, name: 'Asha',
  ambitions: [{ id: 'a1', title: 'Solar business', horizon: '3 years' }],
  assumptions: [
    { id: 's1', ambition_id: 'a1', statement: 'Net metering continues', status: 'challenged' },
    { id: 's2', ambition_id: 'a1', statement: 'Modules stay cheap', status: 'challenged' },
    { id: 's3', ambition_id: 'a1', statement: 'Subsidy continues', status: 'holding' },
  ],
  signals: [
    { assumption_id: 's1', development_id: 'd1', effect: 'challenges', reason: 'r', confidence: 0.9, publisher_count: 2, occurred_at: '2026-11-24T00:00:00Z' },
    { assumption_id: 's1', development_id: 'd2', effect: 'supports', reason: 'r', confidence: 0.6, publisher_count: 1, occurred_at: '2026-11-22T00:00:00Z' },
    { assumption_id: 's2', development_id: 'd3', effect: 'challenges', reason: 'r', confidence: 0.8, publisher_count: 1, occurred_at: '2026-11-23T00:00:00Z' },
  ],
  developments: ['d1', 'd2', 'd3'].map((id) => ({ id, story_id: 'st', headline: `headline ${id}`, occurred_at: '2026-11-24T00:00:00Z', evidence_strength: 'strong', embedding: vec() })),
  stories: [{ id: 'st', title: 'Story', category: 'policy' }],
  sources: [
    { development_id: 'd1', url: 'https://a.test/1', publisher: 'A', published_at: '' },
    { development_id: 'd1', url: 'https://b.test/1', publisher: 'B', published_at: '' },
    { development_id: 'd2', url: 'https://c.test/1', publisher: 'C', published_at: '' },
  ],
  actions,
});

describe('actions in the Relate graph', () => {
  let relate: RelateService;
  beforeEach(() => { closeRelate(); relate = initRelate({ dbPath: ':memory:' }); ensureGraphSchema(relate); });
  afterEach(() => closeRelate());

  it('answers "which evidence led to this action": the trigger first, then the rest of the assumption\'s evidence, with outlets', () => {
    expect(writeUserGraph(relate, input([action()])).actions).toBe(1);
    const [p] = actionProvenance(relate, FID);
    expect(p.title).toBe('Ask two installers about charges');
    expect(p.assumption).toBe('Net metering continues');
    expect(p.evidence.map((e) => [e.developmentId, e.effect, e.triggering])).toEqual([['dev_d1', 'challenges', true], ['dev_d2', 'supports', false]]);
    expect(p.evidence[0].outlets.map((o) => o.publisher).sort()).toEqual(['A', 'B']);
    expect(p.evidence[1].outlets).toHaveLength(1);
  });

  it('finds challenged assumptions with no open action (anti-join) and clears them when an action opens', () => {
    writeUserGraph(relate, input([action()]));
    expect(unaddressedPressure(relate, FID).map((g) => g.assumptionId)).toEqual(['assm_s2']);
    writeUserGraph(relate, input([action(), action({ id: 'x2', assumption_id: 's2', development_id: 'd3', title: 'Re-quote modules' })]));
    expect(unaddressedPressure(relate, FID)).toEqual([]);
  });

  it('a merely proposed action does not count as addressing the pressure', () => {
    writeUserGraph(relate, input([action({ status: 'proposed' })]));
    expect(unaddressedPressure(relate, FID).map((g) => g.assumptionId).sort()).toEqual(['assm_s1', 'assm_s2']);
  });

  it('a finished action no longer counts as addressing the pressure', () => {
    writeUserGraph(relate, input([action({ status: 'completed' })]));
    expect(unaddressedPressure(relate, FID).map((g) => g.assumptionId).sort()).toEqual(['assm_s1', 'assm_s2']);
  });

  it('lists actions per assumption; a re-sync does not duplicate them, and Supabase only wins with a higher version', () => {
    writeUserGraph(relate, input([action()]));
    writeUserGraph(relate, input([action({ title: 'Same version, other title' })]));
    expect(actionsByAssumption(relate, FID).get('assm_s1')!.map((a) => a.title)).toEqual(['Ask two installers about charges']);
    writeUserGraph(relate, input([action({ title: 'Edited elsewhere', version: 2 })]));
    const m = actionsByAssumption(relate, FID);
    expect(m.get('assm_s1')!.map((a) => a.title)).toEqual(['Edited elsewhere']);
    expect(Number(relate.query<{ n: number }>('MATCH (x:Action) RETURN count(x) AS n')[0].n)).toBe(1);
  });

  it('a wiped store is restored from the backing rows, with its edges, and answers the same provenance question', () => {
    writeUserGraph(relate, input([action()]));
    const before = actionProvenance(relate, FID);
    closeRelate();
    relate = initRelate({ dbPath: ':memory:' });
    ensureGraphSchema(relate); // a redeploy on an ephemeral disk: empty store, Supabase still has every row
    expect(actionProvenance(relate, FID)).toEqual([]);
    writeUserGraph(relate, input([action()]));
    expect(actionProvenance(relate, FID)).toEqual(before);
    expect(unaddressedPressure(relate, FID).map((g) => g.assumptionId)).toEqual(['assm_s2']);
  });

  it('an action whose development is missing keeps its node but has no trigger edge', () => {
    writeUserGraph(relate, input([action({ development_id: 'gone' })]));
    const [p] = actionProvenance(relate, FID);
    expect(p.evidence.some((e) => e.triggering)).toBe(false);
    expect(p.evidence.length).toBeGreaterThan(0);
  });

  it('a re-sync that rebuilds the plan keeps the action and re-attaches it', () => {
    writeUserGraph(relate, input([action()]));
    writeUserGraph(relate, { ...input([]), actions: [] });
    expect(actionProvenance(relate, FID)).toHaveLength(1);
    expect(actionProvenance(relate, FID)[0].assumption).toBe('Net metering continues');
  });

});

describe('groupProvenance', () => {
  it('keeps an action with no evidence', () => {
    const r = groupProvenance([{ actionId: 'act_1', title: 't', status: 'accepted', priority: 'high', dueAt: null, reviewAt: null, ambitionId: 'amb_1', ambition: 'A', assumptionId: null, assumption: null, did: null, headline: null, at: null, effect: null, conf: null, publisher: null, url: null, triggerId: null }]);
    expect(r).toHaveLength(1);
    expect(r[0].evidence).toEqual([]);
  });
});

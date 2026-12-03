process.env.NODE_ENV = 'test';
process.env.AUTH_SECRET = 'a'.repeat(32);
process.env.GEMINI_API_KEY = 'test-gemini-key';
process.env.SUPABASE_URL = 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const model = { embedTexts: vi.fn(), embedText: vi.fn(), extractAmbitionProfile: vi.fn(), remember: vi.fn() };
vi.mock('../src/lib/gemini', async (orig) => ({ ...(await orig<object>()), embedTexts: (...a: unknown[]) => model.embedTexts(...a), embedText: (...a: unknown[]) => model.embedText(...a) }));
vi.mock('../src/ai/tasks', async (orig) => ({ ...(await orig<object>()), extractAmbitionProfile: (...a: unknown[]) => model.extractAmbitionProfile(...a) }));
vi.mock('../src/services/memory', () => ({ remember: (...a: unknown[]) => model.remember(...a) }));
// The satellite tables (search concepts, profile) go through the row adapter; a stub that accepts any query chain stands in for it here.
const tables: Array<[string, string]> = [];
const chain: unknown = new Proxy(() => chain, { get: (_t, p) => (p === 'then' ? undefined : chain), apply: () => chain });
vi.mock('../src/lib/supabase', () => ({ supabase: { from: (t: string) => { tables.push([t, '']); return chain; } }, unwrap: () => [], unwrapMaybe: () => null, unwrapVoid: () => undefined }));

import { closeRelate, initRelate, RelateService } from '../src/lib/relate';
import { ensureGraphSchema } from '../src/services/graphRetrieval';
import { liveFounderId } from '../src/services/graphSync';
import { writeUserGraph } from './fixtures/seedUser';
import { createAmbition, hasActiveAmbition, listActiveAmbitions, listAmbitions, updateAmbition, usersWithActiveAmbition } from '../src/services/ambitions';
import { readPlanFromGraph } from '../src/services/plan';

const USER = '11111111-1111-4111-8111-111111111111';
const NEW_USER = '22222222-2222-4222-8222-222222222222';
const onboarding = { role: 'Engineer', activity: 'Building', ambition: 'Launch a solar business in India', direction: '', timeline: '2 years', categories: ['energy'], geography: 'India', depth: '', bidiLang: 'English', reportLang: 'English' };
const vector = Array.from({ length: 768 }, (_, i) => (i === 0 ? 1 : 0));
const profile = { sector: 'energy', geography: ['India'], target_market: 'small commercial', time_horizon: '2 years', goals: [], search_concepts: ['rooftop solar India'] };

describe('ambitions: the node is the record', () => {
  let relate: RelateService;
  beforeEach(() => {
    closeRelate(); relate = initRelate({ dbPath: ':memory:' }); ensureGraphSchema(relate); tables.length = 0;
    for (const f of Object.values(model)) f.mockReset();
    model.embedTexts.mockResolvedValue([vector, vector]);
    model.embedText.mockResolvedValue(vector);
    model.extractAmbitionProfile.mockResolvedValue(profile);
    model.remember.mockResolvedValue(undefined);
  });
  afterEach(() => closeRelate());

  it('onboarding stores one Ambition node (with its embedding) under a founder, and its derived data beside it', async () => {
    const a = await createAmbition(NEW_USER, onboarding);
    expect(relate.query('MATCH (f:Founder {id: $f})-[:PURSUES]->(x:Ambition {id: $a}) WHERE x.embedding IS NOT NULL RETURN x.title AS t', { f: liveFounderId(NEW_USER), a: `amb_${a.id}` })).toEqual([{ t: onboarding.ambition }]);
    expect(tables.map(([t]) => t)).toEqual(expect.arrayContaining(['ambition_context', 'user_intelligence_profiles']));
    expect(model.remember).toHaveBeenCalledTimes(6); // five identity facts and one interest
    expect((await listAmbitions(NEW_USER)).map((x) => x.id)).toEqual([a.id]);
    expect(hasActiveAmbition(NEW_USER)).toBe(true);
    expect(usersWithActiveAmbition()).toEqual([NEW_USER]);
  });

  it('a failed model call stores nothing, and a failure after the node exists removes it again', async () => {
    model.extractAmbitionProfile.mockRejectedValueOnce(new Error('extraction failed'));
    await expect(createAmbition(NEW_USER, onboarding)).rejects.toThrow('extraction failed');
    expect(relate.query('MATCH (a:Ambition) RETURN a.id AS id')).toEqual([]);
    model.remember.mockRejectedValueOnce(new Error('memory failed'));
    await expect(createAmbition(NEW_USER, onboarding)).rejects.toThrow('memory failed');
    expect(relate.query('MATCH (a:Ambition) RETURN a.id AS id')).toEqual([]);
    expect(hasActiveAmbition(NEW_USER)).toBe(false);
  });

  it('a wording change re-embeds and refreshes the search concepts; a plain field change does not call the model', async () => {
    const a = await createAmbition(NEW_USER, onboarding);
    model.embedText.mockClear(); model.extractAmbitionProfile.mockClear();
    await updateAmbition(NEW_USER, a.id, { horizon: '5 years' });
    expect(model.embedText).not.toHaveBeenCalled();
    const edited = await updateAmbition(NEW_USER, a.id, { title: 'Launch a rooftop solar business in India', priority: 1 });
    expect(edited).toMatchObject({ title: 'Launch a rooftop solar business in India', priority: 1, horizon: '5 years' });
    expect(model.embedText).toHaveBeenCalledTimes(1);
    expect(model.extractAmbitionProfile).toHaveBeenCalledTimes(1);
  });

  it('only whitelisted fields reach the graph, and an unknown ambition is not found', async () => {
    const a = await createAmbition(NEW_USER, onboarding);
    await updateAmbition(NEW_USER, a.id, { horizon: '5 years', ownerUserId: 'attacker', 'a.title = "x" //': 'y' } as never);
    expect(relate.query<{ o: string; h: string }>('MATCH (a:Ambition {id: $a}) RETURN a.ownerUserId AS o, a.horizon AS h', { a: `amb_${a.id}` })[0]).toEqual({ o: NEW_USER, h: '5 years' });
    await expect(updateAmbition(NEW_USER, '99999999-9999-4999-8999-999999999999', { title: 'Does not exist here' })).rejects.toThrow(/not found/i);
    await expect(updateAmbition(USER, a.id, { horizon: '1 year' })).rejects.toThrow(/not found/i); // someone else's ambition
  });

  it('archived ambitions leave the list; active ones come back in priority order', async () => {
    const a = await createAmbition(NEW_USER, onboarding);
    const b = await createAmbition(NEW_USER, { ...onboarding, ambition: 'Get a job as an AI engineer in India' });
    await updateAmbition(NEW_USER, b.id, { priority: 1 });
    expect((await listActiveAmbitions(NEW_USER)).map((x) => x.id)).toEqual([b.id, a.id]);
    await updateAmbition(NEW_USER, a.id, { status: 'archived' });
    expect((await listAmbitions(NEW_USER)).map((x) => x.id)).toEqual([b.id]);
    expect((await listActiveAmbitions(NEW_USER)).map((x) => x.id)).toEqual([b.id]);
  });
});

describe('plan reader (stage 3)', () => {
  let relate: RelateService;
  beforeEach(() => { closeRelate(); relate = initRelate({ dbPath: ':memory:' }); ensureGraphSchema(relate); });
  afterEach(() => closeRelate());

  it('reads ambitions, assumptions and judgments from the graph in the shapes the plan page expects', async () => {
    writeUserGraph(relate, {
      userId: USER, name: 'Asha',
      ambitions: [{ id: 'a1', title: 'Solar', horizon: '2y', status: 'active', priority: 2, created_at: '2026-11-01T00:00:00Z' }, { id: 'a2', title: 'Old', horizon: '2y', status: 'archived', priority: 2, created_at: '2026-10-01T00:00:00Z' }],
      assumptions: [{ id: 's1', ambition_id: 'a1', statement: 'Net metering continues', status: 'challenged', decided_at: null, created_at: '2026-11-02T00:00:00Z', updated_at: '2026-11-02T00:00:00Z' }],
      signals: [{ assumption_id: 's1', development_id: 'd1', effect: 'challenges', reason: 'Charges proposed', confidence: 0.9, publisher_count: 3, occurred_at: '2026-11-24T00:00:00Z' }],
      developments: [{ id: 'd1', story_id: 'st', headline: 'Govt proposes charges', occurred_at: '2026-11-24T00:00:00Z', evidence_strength: 'strong', embedding: null }],
      stories: [{ id: 'st', title: 'Story', category: 'policy' }], sources: [],
    });
    const plan = await readPlanFromGraph(USER);
    expect(plan.ambitions).toEqual([{ id: 'a1', title: 'Solar' }]); // archived is excluded
    expect(plan.assumptions).toEqual([{ id: 's1', ambition_id: 'a1', statement: 'Net metering continues', decided_at: null, created_at: '2026-11-02T00:00:00Z' }]);
    expect(plan.signals).toEqual([{ assumption_id: 's1', development_id: 'd1', effect: 'challenges', reason: 'Charges proposed', reconsider: null, publisher_count: 3, occurred_at: '2026-11-24T00:00:00Z', created_at: '2026-11-24T00:00:00Z', headline: 'Govt proposes charges' }]);
  });
});

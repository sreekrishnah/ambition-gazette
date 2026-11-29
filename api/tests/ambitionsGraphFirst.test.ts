process.env.NODE_ENV = 'test';
process.env.AUTH_SECRET = 'a'.repeat(32);
process.env.GEMINI_API_KEY = 'test-gemini-key';
process.env.SUPABASE_URL = 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const sb = { sbCreateAmbition: vi.fn(), sbListAmbitions: vi.fn(), sbUpdateAmbition: vi.fn() };
vi.mock('../src/services/ambitionsBacking', async (orig) => ({ ...(await orig<typeof import('../src/services/ambitionsBacking')>()), sbCreateAmbition: (...a: unknown[]) => sb.sbCreateAmbition(...a), sbListAmbitions: (...a: unknown[]) => sb.sbListAmbitions(...a), sbUpdateAmbition: (...a: unknown[]) => sb.sbUpdateAmbition(...a) }));
let syncFails = false;
vi.mock('../src/services/graphSync', async (orig) => ({ ...(await orig<typeof import('../src/services/graphSync')>()), ensureUserSynced: async () => { if (syncFails) throw new Error('graph unavailable'); } }));
vi.mock('../src/lib/supabase', () => ({ supabase: {}, unwrap: () => [], unwrapMaybe: () => null, unwrapVoid: () => undefined }));

import { closeRelate, initRelate, RelateService } from '../src/lib/relate';
import { backingStatus, flushBacking } from '../src/services/backing';
import { ensureGraphSchema } from '../src/services/graphRetrieval';
import { liveFounderId, writeUserGraph } from '../src/services/graphSync';
import { createAmbition, listActiveAmbitions, listAmbitions, updateAmbition } from '../src/services/ambitions';
import { readPlanFromGraph } from '../src/services/plan';

const USER = '11111111-1111-4111-8111-111111111111';
const NEW_USER = '22222222-2222-4222-8222-222222222222';
const onboarding = { role: 'Engineer', activity: 'Building', ambition: 'Launch a solar business in India', direction: '', timeline: '2 years', categories: ['energy'], geography: 'India', depth: '', bidiLang: 'English', reportLang: 'English' };
const row = (id: string) => ({ id, user_id: NEW_USER, title: onboarding.ambition, description: 'd', horizon: '2 years', geography: 'India', status: 'active', priority: 2, expires_at: null, created_at: '2026-11-26T10:00:00.000Z' });

describe('ambitions: Relate first, Supabase backing', () => {
  let relate: RelateService;
  beforeEach(() => {
    closeRelate(); relate = initRelate({ dbPath: ':memory:' }); ensureGraphSchema(relate); syncFails = false;
    for (const f of Object.values(sb)) f.mockReset().mockResolvedValue(undefined);
    sb.sbCreateAmbition.mockImplementation(async (_u: string, _i: unknown, id: string) => row(id));
    sb.sbListAmbitions.mockResolvedValue([]);
  });
  afterEach(() => closeRelate());

  it('onboarding writes the graph first, with a founder for a new user, then the backing with the same id', async () => {
    const a = await createAmbition(NEW_USER, onboarding);
    expect(sb.sbCreateAmbition).toHaveBeenCalledWith(NEW_USER, onboarding, a.id);
    expect(relate.query('MATCH (f:Founder {id: $f})-[:PURSUES]->(x:Ambition {id: $a}) RETURN x.backing AS b', { f: liveFounderId(NEW_USER), a: `amb_${a.id}` })).toEqual([{ b: 'synced' }]);
    expect((await listAmbitions(NEW_USER)).map((x) => x.id)).toEqual([a.id]);
  });

  it('a failed onboarding leaves nothing behind in the graph, and the error reaches the caller', async () => {
    sb.sbCreateAmbition.mockRejectedValueOnce(new Error('embedding failed'));
    await expect(createAmbition(NEW_USER, onboarding)).rejects.toThrow('embedding failed');
    expect(relate.query('MATCH (a:Ambition) RETURN a.id AS id')).toEqual([]);
    expect(await listAmbitions(NEW_USER)).toEqual([]);
  });

  it('an edit is decided in the graph, survives a Supabase outage as pending, and is delivered later', async () => {
    const a = await createAmbition(NEW_USER, onboarding);
    sb.sbUpdateAmbition.mockRejectedValueOnce(new Error('ETIMEDOUT'));
    const edited = await updateAmbition(NEW_USER, a.id, { title: 'Launch a rooftop solar business in India', priority: 1 });
    expect(edited).toMatchObject({ title: 'Launch a rooftop solar business in India', priority: 1 });
    expect(backingStatus(NEW_USER).pending).toBe(1);
    await flushBacking();
    expect(sb.sbUpdateAmbition).toHaveBeenLastCalledWith(NEW_USER, a.id, { title: 'Launch a rooftop solar business in India', priority: 1 });
    expect(backingStatus(NEW_USER).pending).toBe(0);
  });

  it('only whitelisted fields reach the graph, and an unknown ambition is not found', async () => {
    const a = await createAmbition(NEW_USER, onboarding);
    await updateAmbition(NEW_USER, a.id, { horizon: '5 years', ownerUserId: 'attacker', 'a.title = "x" //': 'y' } as never);
    expect(relate.query<{ o: string; h: string }>('MATCH (a:Ambition {id: $a}) RETURN a.ownerUserId AS o, a.horizon AS h', { a: `amb_${a.id}` })[0]).toEqual({ o: NEW_USER, h: '5 years' });
    await expect(updateAmbition(NEW_USER, '99999999-9999-4999-8999-999999999999', { title: 'Does not exist here' })).rejects.toThrow(/not found/i);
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

  it('falls back to Supabase when the graph cannot answer', async () => {
    sb.sbListAmbitions.mockResolvedValue([{ ...row('from-supabase'), status: 'active' }]);
    syncFails = true;
    expect((await listAmbitions(USER)).map((x) => x.id)).toEqual(['from-supabase']);
    expect((await listActiveAmbitions(USER)).map((x) => x.id)).toEqual(['from-supabase']);
  });
});

describe('plan reader (stage 3)', () => {
  let relate: RelateService;
  beforeEach(() => { closeRelate(); relate = initRelate({ dbPath: ':memory:' }); ensureGraphSchema(relate); syncFails = false; });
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
    expect(plan.signals).toEqual([{ assumption_id: 's1', development_id: 'd1', effect: 'challenges', reason: 'Charges proposed', reconsider: null, publisher_count: 3, occurred_at: '2026-11-24T00:00:00Z', created_at: '2026-11-24T00:00:00Z', developments: { headline: 'Govt proposes charges' } }]);
  });
});

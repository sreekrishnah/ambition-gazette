process.env.NODE_ENV = 'test';
process.env.AUTH_SECRET = 'a'.repeat(32);
process.env.GEMINI_API_KEY = 'test-gemini-key';
process.env.SUPABASE_URL = 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';

import fs from 'fs';
import path from 'path';
import { beforeEach, describe, expect, it } from 'vitest';
import { EMBEDDING_DIMENSIONS } from '../src/config/env';
import { closeRelate, initRelate } from '../src/lib/relate';
import { createRelateDb } from '../src/lib/relateDb';
import { TABLES } from '../src/lib/relateSchema';

type Db = ReturnType<typeof createRelateDb>;
type Row = Record<string, unknown>;

const axis = (i: number): number[] => Array.from({ length: EMBEDDING_DIMENSIONS }, (_, k) => (k === i ? 1 : 0));
const tilt = (i: number, j: number, w: number): number[] => axis(i).map((x, k) => (k === j ? w : x));

let db: Db;

beforeEach(() => {
  closeRelate();
  const relate = initRelate({ dbPath: ':memory:' });
  db = createRelateDb(() => relate);
});

async function ok<T = Row>(q: PromiseLike<{ data: unknown; error: { message: string; code: string } | null }>): Promise<T> {
  const { data, error } = await q;
  if (error) throw new Error(`${error.code} ${error.message}`);
  return data as T;
}
async function fails(q: PromiseLike<{ data: unknown; error: { message: string; code: string } | null }>): Promise<string> {
  const { error } = await q;
  expect(error, 'expected an error').not.toBeNull();
  return error!.code;
}

const user = (email = 'a@x.com') => ok<{ id: string }>(db.from('users').insert({ email }).select('id').single());
const ambition = async (userId: string, title = 'Launch solar') =>
  (await ok<{ id: string }>(db.from('ambitions').insert({ user_id: userId, title }).select('id').single())).id;
const story = async (key = 'k1', embedding?: number[], over: Row = {}) =>
  (await ok<{ id: string }>(db.from('stories').insert({ canonical_key: key, title: `Story ${key}`, last_updated_at: '2026-11-20T00:00:00Z', embedding, ...over }).select('id').single())).id;
const development = async (storyId: string, headline = 'Charges proposed', over: Row = {}) =>
  (await ok<{ id: string }>(db.from('developments').insert({ story_id: storyId, headline, what_changed: 'c', previous_state: 'p', new_state: 'n', ...over }).select('id').single())).id;

describe('inserts and defaults', () => {
  it('fills id, timestamps and column defaults the way the database did', async () => {
    const u = await ok<Row>(db.from('users').insert({ email: 'a@x.com' }).select().single());
    expect(u.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(u.email_alerts).toBe(true);
    expect(new Date(u.created_at as string).toISOString()).toBe(u.created_at);
    expect(u.password_hash).toBeNull();
  });

  it('returns nothing unless select() is chained', async () => {
    expect((await db.from('users').insert({ email: 'a@x.com' })).data).toBeNull();
  });

  it('inserts several rows at once and rolls all back when one is invalid', async () => {
    expect(await fails(db.from('users').insert([{ email: 'ok@x.com' }, { full_name: 'no email' }]))).toBe('23502');
    expect(await ok<Row[]>(db.from('users').select('id'))).toEqual([]);
  });

  it('rejects an unknown column and an unknown table', async () => {
    expect(await fails(db.from('users').insert({ email: 'a@x.com', nope: 1 }))).toBe('42703');
    expect(() => db.from('nope')).toThrow(/does not exist/);
  });

  it('stores text with quotes and Cypher fragments as plain data', async () => {
    const text = "Robert'); MATCH (n) DETACH DELETE n //";
    const u = await user();
    await ok(db.from('ambitions').insert({ user_id: u.id, title: text }));
    expect((await ok<Row[]>(db.from('ambitions').select('title')))[0].title).toBe(text);
    expect(await ok<Row[]>(db.from('users').select('id'))).toHaveLength(1);
  });
});

describe('constraints and their error codes', () => {
  it('not null: 23502', async () => expect(await fails(db.from('users').insert({}))).toBe('23502'));
  it('unique: 23505', async () => {
    await user('a@x.com');
    expect(await fails(db.from('users').insert({ email: 'a@x.com' }))).toBe('23505');
  });
  it('enum check: 23514', async () => {
    const u = await user();
    expect(await fails(db.from('ambitions').insert({ user_id: u.id, title: 't', status: 'weird' }))).toBe('23514');
  });
  it('range check: 23514', async () => {
    const u = await user();
    expect(await fails(db.from('ambitions').insert({ user_id: u.id, title: 't', priority: 9 }))).toBe('23514');
  });
  it('foreign key: 23503', async () => {
    expect(await fails(db.from('ambitions').insert({ user_id: crypto.randomUUID(), title: 't' }))).toBe('23503');
  });
  it('composite unique that ignores nulls (a null part is never a duplicate)', async () => {
    const s = await story();
    const d = await development(s);
    const a1 = (await ok<Row>(db.from('articles').insert({ external_url: 'https://a/1', title: 'A' }).select('id').single())).id as string;
    await ok(db.from('story_sources').insert({ story_id: s, article_id: a1, url: 'https://a/1' }));
    await ok(db.from('story_sources').insert({ story_id: s, article_id: a1, url: 'https://a/1' }));
    await ok(db.from('story_sources').insert({ story_id: s, article_id: a1, development_id: d, url: 'https://a/1' }));
    expect(await fails(db.from('story_sources').insert({ story_id: s, article_id: a1, development_id: d, url: 'https://a/1' }))).toBe('23505');
  });
  it('partial unique: one active memory per topic, archived ones do not count', async () => {
    const u = await user();
    const memory = (over: Row) => db.from('user_memory').insert({ user_id: u.id, memory_type: 'interest', content: 'c', topic: 'solar', ...over });
    await ok(memory({}));
    expect(await fails(memory({}))).toBe('23505');
    await ok(memory({ status: 'archived' }));
    await ok(memory({ topic: 'wind' }));
  });
  it('partial unique: an idempotency key is unique per user only when set', async () => {
    const u = await user();
    const a = await ambition(u.id);
    const action = (over: Row) => db.from('action_commitments').insert({ user_id: u.id, ambition_id: a, title: 'Call supplier', ...over });
    await ok(action({}));
    await ok(action({}));
    await ok(action({ idempotency_key: 'k' }));
    expect(await fails(action({ idempotency_key: 'k' }))).toBe('23505');
  });
  it('check: an action title must be 3 to 240 characters', async () => {
    const u = await user();
    const a = await ambition(u.id);
    expect(await fails(db.from('action_commitments').insert({ user_id: u.id, ambition_id: a, title: 'ab' }))).toBe('23514');
  });
  it('check: world_coverage cannot be both must_know and suppression_allowed', async () => {
    const u = await user();
    const d = await development(await story());
    expect(await fails(db.from('world_coverage').insert({ user_id: u.id, development_id: d, must_know: true, suppression_allowed: true }))).toBe('23514');
  });
  it('bad timestamp and bad number: 22P02', async () => {
    const u = await user();
    expect(await fails(db.from('ambitions').insert({ user_id: u.id, title: 't', expires_at: 'tomorrow-ish' }))).toBe('22P02');
    expect(await fails(db.from('ambitions').insert({ user_id: u.id, title: 't', priority: 'high' }))).toBe('22P02');
  });
});

describe('selecting', () => {
  beforeEach(async () => {
    for (const [i, status] of ['active', 'paused', 'active', 'archived'].entries()) {
      const u = i === 0 ? await user() : (await ok<Row[]>(db.from('users').select('id')))[0];
      await ok(db.from('ambitions').insert({ user_id: u.id, title: `T${i}`, status, priority: (i % 3) + 1 }));
    }
  });

  it('eq, neq, in, is, not', async () => {
    const titles = async (q: PromiseLike<{ data: unknown; error: unknown }>) => ((await ok<Row[]>(q as never)).map((r) => r.title) as string[]).sort();
    expect(await titles(db.from('ambitions').select('title').eq('status', 'active'))).toEqual(['T0', 'T2']);
    expect(await titles(db.from('ambitions').select('title').neq('status', 'active'))).toEqual(['T1', 'T3']);
    expect(await titles(db.from('ambitions').select('title').in('status', ['paused', 'archived']))).toEqual(['T1', 'T3']);
    expect(await titles(db.from('ambitions').select('title').is('expires_at', null))).toHaveLength(4);
    expect(await titles(db.from('ambitions').select('title').not('expires_at', 'is', null))).toEqual([]);
    expect(await titles(db.from('ambitions').select('title').in('status', []))).toEqual([]);
  });

  it('orders ascending and descending with a limit, and projects only the asked columns', async () => {
    const rows = await ok<Row[]>(db.from('ambitions').select('title, priority').order('priority', { ascending: false }).order('title').limit(2));
    // priorities are T0=1, T1=2, T2=3, T3=1: highest first, then by title
    expect(rows).toEqual([{ title: 'T2', priority: 3 }, { title: 'T1', priority: 2 }]);
    expect(Object.keys(rows[0])).toEqual(['title', 'priority']);
  });

  it('nulls sort last ascending and first descending, as Postgres does', async () => {
    const u = (await ok<Row[]>(db.from('users').select('id')))[0].id as string;
    await ok(db.from('ambitions').insert({ user_id: u, title: 'with expiry', expires_at: '2027-01-01T00:00:00Z' }));
    const asc = await ok<Row[]>(db.from('ambitions').select('title, expires_at').order('expires_at'));
    expect(asc[0].title).toBe('with expiry');
    const desc = await ok<Row[]>(db.from('ambitions').select('title, expires_at').order('expires_at', { ascending: false }));
    expect(desc[0].expires_at).toBeNull();
  });

  it('compares timestamps as instants, whatever offset they were written with', async () => {
    const u = (await ok<Row[]>(db.from('users').select('id')))[0].id as string;
    await ok(db.from('ambitions').insert({ user_id: u, title: 'early', expires_at: '2026-11-20T10:00:00+05:30' }));
    await ok(db.from('ambitions').insert({ user_id: u, title: 'late', expires_at: '2026-11-20T10:00:00Z' }));
    const after = await ok<Row[]>(db.from('ambitions').select('title').gte('expires_at', '2026-11-20T06:00:00Z'));
    expect(after.map((r) => r.title)).toEqual(['late']);
  });

  it('or() with and() groups, the form the pipeline uses for heartbeats', async () => {
    const u = (await ok<Row[]>(db.from('users').select('id')))[0].id as string;
    const job = (over: Row) => db.from('fetch_jobs').insert({ user_id: u, status: 'running', ...over });
    await ok(job({ heartbeat_at: '2026-11-20T10:00:00.000Z', progress: 'alive' }));
    await ok(job({ started_at: '2026-11-20T10:00:00.000Z', progress: 'no heartbeat, recent' }));
    await ok(job({ started_at: '2026-11-01T10:00:00.000Z', progress: 'no heartbeat, old' }));
    await ok(job({ heartbeat_at: '2026-11-01T10:00:00.000Z', progress: 'stale' }));
    const cutoff = '2026-11-15T00:00:00.000Z';
    const alive = await ok<Row[]>(db.from('fetch_jobs').select('progress').or(`heartbeat_at.gte.${cutoff},and(heartbeat_at.is.null,started_at.gte.${cutoff})`));
    expect(alive.map((r) => r.progress).sort()).toEqual(['alive', 'no heartbeat, recent']);
  });

  it('single and maybeSingle report zero or many rows like PostgREST', async () => {
    expect(await fails(db.from('ambitions').select('id').eq('title', 'nope').single())).toBe('PGRST116');
    expect(await ok(db.from('ambitions').select('id').eq('title', 'nope').maybeSingle())).toBeNull();
    expect(await fails(db.from('ambitions').select('id').maybeSingle())).toBe('PGRST116');
    expect(((await ok<Row>(db.from('ambitions').select('title').eq('title', 'T0').single())) as Row).title).toBe('T0');
  });

  it('counts with head', async () => {
    const r = await db.from('ambitions').select('id', { count: 'exact', head: true }).eq('status', 'active');
    expect(r.data).toBeNull();
    expect(r.count).toBe(2);
  });

  it('rejects a filter on a column that does not exist', async () => {
    expect(await fails(db.from('ambitions').select('id').eq('nope', 1))).toBe('42703');
  });
});

describe('embedded tables', () => {
  it('forward: a development carries its story; a reverse one is a list', async () => {
    const s = await story('k1');
    await development(s, 'First');
    await development(s, 'Second');
    const dev = await ok<Row[]>(db.from('developments').select('headline, stories(title)').order('headline'));
    expect(dev).toEqual([{ headline: 'First', stories: { title: 'Story k1' } }, { headline: 'Second', stories: { title: 'Story k1' } }]);

    const u = await user();
    const a = await ambition(u.id);
    await ok(db.from('ambition_context').insert({ ambition_id: a, search_concepts: ['solar', 'tariff'] }));
    const amb = await ok<Row[]>(db.from('ambitions').select('id, ambition_context(search_concepts)'));
    expect(amb[0].ambition_context).toEqual([{ search_concepts: ['solar', 'tariff'] }]);
  });

  it('a reverse embed over a unique foreign key is one object, not a list', async () => {
    const u = await user();
    await ok(db.from('user_intelligence_profiles').insert({ user_id: u.id, role: 'founder' }));
    const rows = await ok<Row[]>(db.from('users').select('id, user_intelligence_profiles(role)'));
    expect(rows[0].user_intelligence_profiles).toEqual({ role: 'founder' });
  });

  it('inner embed with a filter on the embedded table, the ownership check the app uses', async () => {
    const a = await user('a@x.com');
    const b = await user('b@x.com');
    const mine = (await ok<Row>(db.from('daily_reports').insert({ user_id: a.id, report_date: '2026-11-20' }).select('id').single())).id as string;
    const theirs = (await ok<Row>(db.from('daily_reports').insert({ user_id: b.id, report_date: '2026-11-20' }).select('id').single())).id as string;
    const item = async (reportId: string) => (await ok<Row>(db.from('report_items').insert({ report_id: reportId, headline: 'h' }).select('id').single())).id as string;
    const mineItem = await item(mine);
    const theirItem = await item(theirs);
    const q = (id: string) => db.from('report_items').select('headline, daily_reports!inner(user_id)').eq('id', id).eq('daily_reports.user_id', a.id).maybeSingle();
    expect(await ok<Row>(q(mineItem))).toEqual({ headline: 'h', daily_reports: { user_id: a.id } });
    expect(await ok(q(theirItem))).toBeNull();
  });

  it('an alias over a foreign key column names the relationship', async () => {
    const u = await user();
    const a = await ambition(u.id);
    const d = await development(await story(), 'The challenger');
    await ok(db.from('ambition_assumptions').insert({ ambition_id: a, user_id: u.id, statement: 's', status: 'challenged', challenged_by_development_id: d }));
    const rows = await ok<Row[]>(db.from('ambition_assumptions').select('statement, developments:challenged_by_development_id(headline)'));
    expect(rows).toEqual([{ statement: 's', developments: { headline: 'The challenger' } }]);
  });

  it('an embed with nothing to join is null', async () => {
    const u = await user();
    const a = await ambition(u.id);
    await ok(db.from('ambition_assumptions').insert({ ambition_id: a, user_id: u.id, statement: 's' }));
    const rows = await ok<Row[]>(db.from('ambition_assumptions').select('statement, developments:challenged_by_development_id(headline)'));
    expect(rows[0].developments).toBeNull();
  });
});

describe('update, upsert, delete', () => {
  it('update returns the changed rows and leaves others alone', async () => {
    const u = await user();
    await ambition(u.id, 'A');
    await ambition(u.id, 'B');
    const changed = await ok<Row[]>(db.from('ambitions').update({ status: 'paused' }).eq('title', 'A').select('title, status'));
    expect(changed).toEqual([{ title: 'A', status: 'paused' }]);
    expect((await ok<Row[]>(db.from('ambitions').select('status').eq('title', 'B')))[0].status).toBe('active');
  });

  it('an update that breaks a constraint changes nothing', async () => {
    const u = await user();
    await ambition(u.id, 'A');
    expect(await fails(db.from('ambitions').update({ status: 'bogus' }).eq('title', 'A'))).toBe('23514');
    expect((await ok<Row[]>(db.from('ambitions').select('status')))[0].status).toBe('active');
  });

  it('setting a column to null clears it', async () => {
    const u = await user();
    await ok(db.from('users').update({ full_name: 'Ada' }).eq('id', u.id));
    await ok(db.from('users').update({ full_name: null }).eq('id', u.id));
    expect((await ok<Row>(db.from('users').select('full_name').eq('id', u.id).single())).full_name).toBeNull();
  });

  it('upsert updates on the conflict key and inserts otherwise', async () => {
    const u = await user();
    const first = await ok<Row[]>(db.from('daily_reports').upsert({ user_id: u.id, report_date: '2026-11-20', summary: 'one' }, { onConflict: 'user_id,report_date' }).select('id, summary'));
    const second = await ok<Row[]>(db.from('daily_reports').upsert({ user_id: u.id, report_date: '2026-11-20', summary: 'two' }, { onConflict: 'user_id,report_date' }).select('id, summary'));
    expect(second[0].id).toBe(first[0].id);
    expect(second[0].summary).toBe('two');
    await ok(db.from('daily_reports').upsert({ user_id: u.id, report_date: '2026-11-21' }, { onConflict: 'user_id,report_date' }));
    expect(await ok<Row[]>(db.from('daily_reports').select('id'))).toHaveLength(2);
  });

  it('upsert with ignoreDuplicates keeps the existing row', async () => {
    const u = await user();
    const row = { user_id: u.id, report_date: '2026-11-20' };
    await ok(db.from('daily_reports').upsert({ ...row, summary: 'keep' }, { onConflict: 'user_id,report_date' }));
    await ok(db.from('daily_reports').upsert({ ...row, summary: 'drop' }, { onConflict: 'user_id,report_date', ignoreDuplicates: true }));
    expect((await ok<Row[]>(db.from('daily_reports').select('summary')))[0].summary).toBe('keep');
  });

  it('delete cascades down the foreign keys', async () => {
    const u = await user();
    const a = await ambition(u.id);
    await ok(db.from('ambition_assumptions').insert({ ambition_id: a, user_id: u.id, statement: 's' }));
    await ok(db.from('users').delete().eq('id', u.id));
    expect(await ok<Row[]>(db.from('ambitions').select('id'))).toEqual([]);
    expect(await ok<Row[]>(db.from('ambition_assumptions').select('id'))).toEqual([]);
  });

  it('delete sets a nullable reference to null instead of deleting', async () => {
    const u = await user();
    const a = await ambition(u.id);
    const d = await development(await story());
    await ok(db.from('ambition_assumptions').insert({ ambition_id: a, user_id: u.id, statement: 's', challenged_by_development_id: d }));
    await ok(db.from('developments').delete().eq('id', d));
    expect((await ok<Row[]>(db.from('ambition_assumptions').select('challenged_by_development_id')))[0].challenged_by_development_id).toBeNull();
  });

  it('delete is refused while a restricting reference exists', async () => {
    const u = await user();
    const s = await story();
    const d = await development(s);
    await ok(db.from('tracked_stories').insert({ user_id: u.id, story_id: s, last_seen_development_id: d }));
    expect(await fails(db.from('developments').delete().eq('id', d))).toBe('23503');
    expect(await ok<Row[]>(db.from('developments').select('id'))).toHaveLength(1);
  });
});

describe('append-only history', () => {
  async function commitmentWithUpdate() {
    const u = await user();
    const a = await ambition(u.id);
    const c = (await ok<Row>(db.from('action_commitments').insert({ user_id: u.id, ambition_id: a, title: 'Call supplier' }).select('id').single())).id as string;
    await ok(db.from('commitment_updates').insert({ commitment_id: c, user_id: u.id, kind: 'accepted' }));
    return { u, c };
  }

  it('updates and deletes of history are refused (P0001)', async () => {
    await commitmentWithUpdate();
    expect(await fails(db.from('commitment_updates').update({ note: 'edited' }).eq('kind', 'accepted'))).toBe('P0001');
    expect(await fails(db.from('commitment_updates').delete().eq('kind', 'accepted'))).toBe('P0001');
  });

  it('deleting a commitment that has history is refused too, because the cascade would delete history', async () => {
    const { c } = await commitmentWithUpdate();
    expect(await fails(db.from('action_commitments').delete().eq('id', c))).toBe('P0001');
    expect(await ok<Row[]>(db.from('action_commitments').select('id'))).toHaveLength(1);
  });

  it('new history can still be appended, with the expectation answer in the original insert', async () => {
    const { u, c } = await commitmentWithUpdate();
    await ok(db.from('commitment_updates').insert({ commitment_id: c, user_id: u.id, kind: 'completed', expectation: 'met' }));
    expect(await fails(db.from('commitment_updates').insert({ commitment_id: c, user_id: u.id, kind: 'completed', expectation: 'maybe' }))).toBe('23514');
  });
});

describe('documents, lists and vectors', () => {
  it('round trips JSON documents, lists and nested values', async () => {
    const s = await story('j', undefined, { entities_json: ['MNRE', 'RBI'] });
    const rows = await ok<Row[]>(db.from('stories').select('entities_json').eq('id', s));
    expect(rows[0].entities_json).toEqual(['MNRE', 'RBI']);
    const u = await user();
    const r = (await ok<Row>(db.from('daily_reports').insert({ user_id: u.id, report_date: '2026-11-20' }).select('id').single())).id as string;
    await ok(db.from('briefing_scripts').insert({ user_id: u.id, report_id: r, script: { turns: [{ say: 'Hi "there"', n: 1 }] } }));
    expect((await ok<Row>(db.from('briefing_scripts').select('script').single())).script).toEqual({ turns: [{ say: 'Hi "there"', n: 1 }] });
  });

  it('uses the declared default for a list column', async () => {
    const u = await user();
    await ok(db.from('bidi_sessions').insert({ user_id: u.id }));
    const row = await ok<Row>(db.from('bidi_sessions').select('discussed_story_ids, status').single());
    expect(row).toEqual({ discussed_story_ids: [], status: 'active' });
  });

  it('stores a 768 number embedding and reads it back as JSON text, like pgvector; rejects another size', async () => {
    const s = await story('v', axis(3));
    const back = (await ok<Row>(db.from('stories').select('embedding').eq('id', s).single())).embedding;
    expect(typeof back).toBe('string');
    const parsed = JSON.parse(back as string) as number[];
    expect(parsed).toHaveLength(EMBEDDING_DIMENSIONS);
    expect(parsed[3]).toBe(1);
    expect(await fails(db.from('stories').insert({ canonical_key: 'bad', title: 't', embedding: [1, 2, 3] }))).toBe('22000');
  });

  it('accepts the pgvector text form an old caller may send', async () => {
    const s = await story('t', undefined);
    await ok(db.from('stories').update({ embedding: JSON.stringify(axis(1)) }).eq('id', s));
    expect((JSON.parse((await ok<Row>(db.from('stories').select('embedding').eq('id', s).single())).embedding as string) as number[])[1]).toBe(1);
  });
});

describe('rpc: limits', () => {
  it('allows two refreshes a day, then refuses', async () => {
    const u = await user();
    const run = async () => (await ok<boolean>(db.rpc('consume_daily_run', { p_user_id: u.id })));
    expect([await run(), await run(), await run()]).toEqual([true, true, false]);
  });

  it('voice sessions: counts, refuses at the session limit, refunds', async () => {
    const u = await user();
    const take = () => ok<string>(db.rpc('consume_voice_session', { p_user_id: u.id, p_session_limit: 2, p_token_limit: 1000 }));
    expect([await take(), await take(), await take()]).toEqual(['ok', 'ok', 'sessions']);
    await ok(db.rpc('refund_voice_session', { p_user_id: u.id }));
    expect(await take()).toBe('ok');
  });

  it('voice tokens: adds, never goes negative, and the token limit refuses', async () => {
    const u = await user();
    await ok(db.rpc('add_voice_tokens', { p_user_id: u.id, p_tokens: 500 }));
    await ok(db.rpc('add_voice_tokens', { p_user_id: u.id, p_tokens: -50 }));
    expect(await ok<string>(db.rpc('consume_voice_session', { p_user_id: u.id, p_session_limit: 9, p_token_limit: 500 }))).toBe('tokens');
    expect(await ok<string>(db.rpc('consume_voice_session', { p_user_id: u.id, p_session_limit: 9, p_token_limit: 501 }))).toBe('ok');
  });

  it('an unknown function is an error, not silence', async () => {
    expect(await fails(db.rpc('nope', {}))).toBe('42883');
  });
});

describe('rpc: similarity search', () => {
  it('match_stories answers from Relate\'s index in plain cosine terms: 1 identical, 0 orthogonal', async () => {
    await story('a', axis(0));
    await story('b', axis(1));
    const hits = await ok<Row[]>(db.rpc('match_stories', { p_embedding: axis(0), p_limit: 5, p_since: null }));
    expect(hits[0].title).toBe('Story a');
    expect(hits[0].similarity as number).toBeCloseTo(1, 3);
    expect(hits[1].similarity as number).toBeCloseTo(0, 3);
  });

  it('match_stories keeps only active stories newer than the cutoff, widening its search to find them', async () => {
    for (let i = 0; i < 12; i += 1) await story(`old${i}`, tilt(0, i + 1, 0.01 * (i + 1)), { last_updated_at: '2026-01-01T00:00:00Z' });
    await story('fresh', tilt(0, 40, 0.9), { last_updated_at: '2026-11-20T00:00:00Z' });
    await story('gone', axis(0), { status: 'archived', last_updated_at: '2026-11-20T00:00:00Z' });
    const hits = await ok<Row[]>(db.rpc('match_stories', { p_embedding: axis(0), p_limit: 1, p_since: '2026-06-01T00:00:00Z' }));
    expect(hits.map((h) => h.title)).toEqual(['Story fresh']);
  });

  it('match_developments searches inside one story and honours the date cutoff', async () => {
    const s = await story('s');
    const other = await story('o');
    const near = await development(s, 'near', { embedding: axis(0), occurred_at: '2026-11-20T00:00:00Z' });
    await development(s, 'far', { embedding: axis(5), occurred_at: '2026-11-20T00:00:00Z' });
    await development(other, 'elsewhere', { embedding: axis(0), occurred_at: '2026-11-20T00:00:00Z' });
    const hits = await ok<Row[]>(db.rpc('match_developments', { p_embedding: axis(0), p_story_id: s, p_limit: 5, p_since: null }));
    expect(hits.map((h) => h.id)).toEqual([near, hits[1].id]);
    expect(hits[0].similarity as number).toBeCloseTo(1, 5);
    expect(hits).toHaveLength(2);
    const recent = await ok<Row[]>(db.rpc('match_developments', { p_embedding: axis(0), p_story_id: s, p_limit: 5, p_since: '2026-12-01T00:00:00Z' }));
    expect(recent).toEqual([]);
  });

  it('match_ambitions is per user and skips paused and expired ambitions', async () => {
    const a = await user('a@x.com');
    const b = await user('b@x.com');
    const mk = (userId: string, title: string, over: Row = {}) => db.from('ambitions').insert({ user_id: userId, title, embedding: axis(0), ...over });
    await ok(mk(a.id, 'mine'));
    await ok(mk(a.id, 'paused', { status: 'paused' }));
    await ok(mk(a.id, 'expired', { expires_at: '2020-01-01T00:00:00Z' }));
    await ok(mk(b.id, 'theirs'));
    const hits = await ok<Row[]>(db.rpc('match_ambitions', { p_user_id: a.id, p_embedding: axis(0), p_limit: 5 }));
    expect(hits.map((h) => h.title)).toEqual(['mine']);
  });

  it('match_memory is per user and skips archived memory', async () => {
    const a = await user('a@x.com');
    const mem = (over: Row) => db.from('user_memory').insert({ user_id: a.id, memory_type: 'interest', content: 'c', embedding: axis(2), ...over });
    await ok(mem({ topic: 'solar' }));
    await ok(mem({ topic: 'old', status: 'archived' }));
    const hits = await ok<Row[]>(db.rpc('match_memory', { p_user_id: a.id, p_embedding: axis(2), p_limit: 5 }));
    expect(hits.map((h) => h.topic)).toEqual(['solar']);
  });
});

describe('schema integrity', () => {
  it('every foreign key names a real table and a real column', () => {
    for (const def of TABLES.values()) {
      for (const [col, fk] of def.fks) {
        expect(def.columns.has(col), `${def.name}.${col}`).toBe(true);
        expect(TABLES.has(fk.table), `${def.name}.${col} -> ${fk.table}`).toBe(true);
      }
      for (const key of def.unique) for (const col of key.cols) expect(def.columns.has(col), `${def.name} unique ${col}`).toBe(true);
      for (const col of Object.keys(def.enums)) expect(def.columns.has(col), `${def.name} enum ${col}`).toBe(true);
      for (const col of def.pk) expect(def.columns.has(col), `${def.name} pk ${col}`).toBe(true);
    }
  });

  it('every table the source code reads or writes exists', () => {
    const named = new Set<string>();
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.name.endsWith('.ts') && entry.name !== 'relateDb.ts') {
          for (const m of fs.readFileSync(full, 'utf8').matchAll(/\.from\('([a-z_]+)'\)/g)) named.add(m[1]);
        }
      }
    };
    walk(path.join(__dirname, '..', 'src'));
    const missing = [...named].filter((n) => !TABLES.has(n));
    expect(missing).toEqual([]);
    expect(named.size).toBeGreaterThan(20);
  });

  it('every function the source code calls through rpc exists', async () => {
    const called = new Set<string>();
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.name.endsWith('.ts') && entry.name !== 'relateDb.ts') {
          for (const m of fs.readFileSync(full, 'utf8').matchAll(/(?:rpc|rpcRows)(?:<[^>]*>)?\('([a-z_]+)'/g)) called.add(m[1]);
        }
      }
    };
    walk(path.join(__dirname, '..', 'src'));
    for (const name of called) {
      const { error } = await db.rpc(name, { p_user_id: crypto.randomUUID(), p_embedding: axis(0), p_session_limit: 1, p_token_limit: 1, p_tokens: 0 });
      expect(error?.code, name).not.toBe('42883');
    }
    expect(called.size).toBeGreaterThanOrEqual(8);
  });
});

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
import { table, TableDef, TABLES } from '../src/lib/relateSchema';

// The app keeps ambitions as graph nodes, not a table, so the adapter's constraint tests use this stand-in with the shape the table used to have.
const priorityCheck = (r: Row) => (typeof r.priority === 'number' && (r.priority < 1 || r.priority > 3) ? 'ambitions_priority_check' : null);
(TABLES as Map<string, TableDef>).set(
  'ambitions',
  table('ambitions', "id:u=uuid user_id:u! title:s! status:s='active' priority:n!=2 expires_at:t created_at:t=now updated_at:t=now", {
    fks: { user_id: 'users:cascade' },
    enums: { status: ['active', 'paused', 'achieved', 'archived'] },
    checks: [priorityCheck],
  }),
);
TABLES.get('ambition_context')!.fks.set('ambition_id', { table: 'ambitions', onDelete: 'cascade' });
TABLES.get('ambition_context')!.links.length = 0;
const ACTION_STATUSES = ['proposed', 'accepted', 'scheduled', 'in_progress', 'completed', 'blocked', 'dismissed', 'superseded', 'expired'];
const titleLength = (r: Row) => (typeof r.title === 'string' && (r.title.length < 3 || r.title.length > 240) ? 'action_commitments_title_check' : null);
(TABLES as Map<string, TableDef>).set(
  'action_commitments',
  table(
    'action_commitments',
    "id:u=uuid user_id:u! ambition_id:u! assumption_id:u development_id:u title:s! status:s!='proposed' priority:s!='medium' superseded_by:u idempotency_key:s action_fingerprint:s created_at:t!=now updated_at:t!=now version:n!=1",
    {
      fks: { user_id: 'users:cascade', ambition_id: 'ambitions:cascade', superseded_by: 'action_commitments:null' },
      enums: { priority: ['low', 'medium', 'high', 'urgent'], status: ACTION_STATUSES },
      checks: [titleLength],
      unique: [
        { cols: ['user_id', 'idempotency_key'], when: (r) => r.idempotency_key != null },
        { cols: ['user_id', 'development_id', 'action_fingerprint'], when: (r) => r.development_id != null && !['completed', 'dismissed', 'superseded', 'expired'].includes(String(r.status)) },
      ],
    },
  ),
);
for (const name of ['commitment_updates', 'commitment_evidence', 'commitment_reassessments']) {
  TABLES.get(name)!.fks.set('commitment_id', { table: 'action_commitments', onDelete: 'cascade' });
  TABLES.get(name)!.links.length = 0;
}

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
    const u = await user();
    const r = (await ok<Row>(db.from('daily_reports').insert({ user_id: u.id, report_date: '2026-11-20' }).select('id').single())).id as string;
    const dev = crypto.randomUUID();
    const item = (over: Row) => db.from('report_items').insert({ report_id: r, headline: 'h', ...over });
    await ok(item({}));
    await ok(item({}));
    await ok(item({ development_id: dev }));
    expect(await fails(item({ development_id: dev }))).toBe('23505');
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
  it('a reverse embed is a list', async () => {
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
    await ok(db.from('action_commitments').insert({ user_id: u.id, ambition_id: a, title: 'Call supplier' }));
    const rows = await ok<Row[]>(db.from('action_commitments').select('title, parent:ambition_id(title)'));
    expect(rows).toEqual([{ title: 'Call supplier', parent: { title: 'Launch solar' } }]);
  });

  it('an embed with nothing to join is null', async () => {
    const u = await user();
    const a = await ambition(u.id);
    await ok(db.from('action_commitments').insert({ user_id: u.id, ambition_id: a, title: 'Call supplier' }));
    const rows = await ok<Row[]>(db.from('action_commitments').select('title, next:superseded_by(title)'));
    expect(rows[0].next).toBeNull();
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
    await ok(db.from('action_commitments').insert({ user_id: u.id, ambition_id: a, title: 'Call supplier' }));
    await ok(db.from('users').delete().eq('id', u.id));
    expect(await ok<Row[]>(db.from('ambitions').select('id'))).toEqual([]);
    expect(await ok<Row[]>(db.from('action_commitments').select('id'))).toEqual([]);
  });

  it('delete sets a nullable reference to null instead of deleting', async () => {
    const u = await user();
    const a = await ambition(u.id);
    const old = (await ok<Row>(db.from('action_commitments').insert({ user_id: u.id, ambition_id: a, title: 'Call supplier' }).select('id').single())).id as string;
    await ok(db.from('action_commitments').insert({ user_id: u.id, ambition_id: a, title: 'Call again', superseded_by: old }));
    await ok(db.from('action_commitments').delete().eq('id', old));
    expect((await ok<Row[]>(db.from('action_commitments').select('superseded_by')))[0].superseded_by).toBeNull();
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
    const u = await user();
    const amb = await ambition(u.id);
    await ok(db.from('ambition_context').insert({ ambition_id: amb, goals_json: ['MNRE', 'RBI'] }));
    expect((await ok<Row[]>(db.from('ambition_context').select('goals_json')))[0].goals_json).toEqual(['MNRE', 'RBI']);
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
    const u = await user();
    await ok(db.from('user_intelligence_profiles').insert({ user_id: u.id, embedding: axis(3) }));
    const back = (await ok<Row>(db.from('user_intelligence_profiles').select('embedding').single())).embedding;
    expect(typeof back).toBe('string');
    const parsed = JSON.parse(back as string) as number[];
    expect(parsed).toHaveLength(EMBEDDING_DIMENSIONS);
    expect(parsed[3]).toBe(1);
    const other = await user('b@x.com');
    expect(await fails(db.from('user_intelligence_profiles').insert({ user_id: other.id, embedding: [1, 2, 3] }))).toBe('22000');
  });

  it('accepts the pgvector text form an old caller may send', async () => {
    const u = await user();
    await ok(db.from('user_intelligence_profiles').insert({ user_id: u.id }));
    await ok(db.from('user_intelligence_profiles').update({ embedding: JSON.stringify(axis(1)) }).eq('user_id', u.id));
    expect((JSON.parse((await ok<Row>(db.from('user_intelligence_profiles').select('embedding').single())).embedding as string) as number[])[1]).toBe(1);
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
    expect(named.size).toBeGreaterThan(15);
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
    expect(called.size).toBeGreaterThanOrEqual(4);
  });
});

describe('operational tables kept outside Relate', () => {
  it('accepts a user_id whose user is not in Relate, but still checks core parents', async () => {
    const relate = initRelate({ dbPath: ':memory:' });
    const split = createRelateDb(() => relate, { opsOutside: true });
    const uid = '11111111-1111-4111-8111-111111111111';
    const made = await split.from('ambitions').insert({ user_id: uid, title: 'Launch solar' }).select('id').single();
    expect(made.error).toBeNull();
    const orphan = await split.from('action_commitments').insert({ ambition_id: '22222222-2222-4222-8222-222222222222', user_id: uid, title: 'Call supplier' });
    expect(orphan.error?.code).toBe('23503');
  });

  it('checks the user when operational tables are in Relate too', async () => {
    const made = await db.from('ambitions').insert({ user_id: '11111111-1111-4111-8111-111111111111', title: 'x' });
    expect(made.error?.code).toBe('23503');
  });
});

describe('rows connected to the graph', () => {
  it('links a briefing and its items to the person, the development, the ambition and the assumption they flag', async () => {
    const relate = initRelate({ dbPath: ':memory:' });
    db = createRelateDb(() => relate);
    const u = await user();
    relate.executeWrite(
      `CREATE (:Founder {id: $f}), (:Development {id: 'dev_d1'}), (:Ambition {id: 'amb_a1'}), (:Assumption {id: 'assm_s1'})`,
      { f: `founder_${u.id}` },
    );
    const report = (await ok<Row>(db.from('daily_reports').insert({ user_id: u.id, report_date: '2026-11-20' }).select('id').single())).id as string;
    const item = (await ok<Row>(
      db.from('report_items').insert({ report_id: report, development_id: 'd1', ambition_id: null, assumption_id: 's1', headline: 'h' }).select('id').single(),
    )).id as string;
    const reach = () =>
      relate.query<{ n: number }>(
        `MATCH (:Founder {id: $f})-[:RECEIVED]->(:Tbl_daily_reports {id: $r})-[:INCLUDES]->(i:Tbl_report_items {id: $i})-[:ABOUT]->(:Development {id: 'dev_d1'}), (i)-[:FLAGS]->(:Assumption {id: 'assm_s1'}) RETURN count(i) AS n`,
        { f: `founder_${u.id}`, r: report, i: item },
      )[0].n;
    expect(reach()).toBe(1);
    // Changing a linked column moves the edge; deleting the row removes it.
    await ok(db.from('report_items').update({ assumption_id: null }).eq('id', item));
    expect(relate.query<{ n: number }>(`MATCH (:Tbl_report_items {id: $i})-[e:FLAGS]->() RETURN count(e) AS n`, { i: item })[0].n).toBe(0);
    await ok(db.from('report_items').delete().eq('id', item));
    expect(relate.query<{ n: number }>(`MATCH (:Tbl_daily_reports {id: $r})-[e:INCLUDES]->() RETURN count(e) AS n`, { r: report })[0].n).toBe(0);
  });
});

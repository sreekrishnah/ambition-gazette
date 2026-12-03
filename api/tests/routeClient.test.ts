process.env.NODE_ENV = 'test';
process.env.AUTH_SECRET = 'a'.repeat(32);
process.env.GEMINI_API_KEY = 'test-gemini-key';
process.env.SUPABASE_URL = 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';

import { describe, expect, it } from 'vitest';
import { routeClient } from '../src/lib/supabase';
import { OPS_RPCS, OPS_TABLES, TABLES } from '../src/lib/relateSchema';

const spy = (name: string, calls: string[]) =>
  ({ from: (t: string) => (calls.push(`${name}:from:${t}`), {}), rpc: (fn: string) => (calls.push(`${name}:rpc:${fn}`), {}) }) as never;

describe('routeClient: core in Relate, operational data elsewhere', () => {
  it.each([...OPS_TABLES])('sends %s to the operational store', (table) => {
    const calls: string[] = [];
    routeClient(spy('core', calls), spy('ops', calls)).from(table);
    expect(calls).toEqual([`ops:from:${table}`]);
  });

  it.each(['ambitions', 'daily_reports', 'action_commitments'])('sends %s to Relate', (table) => {
    const calls: string[] = [];
    routeClient(spy('core', calls), spy('ops', calls)).from(table);
    expect(calls).toEqual([`core:from:${table}`]);
  });

  it('sends the usage-limit functions to the operational store', () => {
    const calls: string[] = [];
    const client = routeClient(spy('core', calls), spy('ops', calls));
    for (const fn of OPS_RPCS) client.rpc(fn);
    expect(calls).toEqual([...OPS_RPCS].map((fn) => `ops:rpc:${fn}`));
  });

  it('names only tables that exist in the schema', () => {
    for (const t of OPS_TABLES) expect(TABLES.has(t), t).toBe(true);
  });

  it('keeps operational tables free of references to core tables, which Postgres could not check', () => {
    for (const name of OPS_TABLES) {
      for (const fk of TABLES.get(name)!.fks.values()) {
        const ok = OPS_TABLES.has(fk.table) || name === 'commitment_notifications';
        expect(ok, `${name} -> ${fk.table}`).toBe(true);
      }
    }
  });
});

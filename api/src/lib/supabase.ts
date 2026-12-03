import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { env } from '../config/env';
import { errors } from './errors';
import { createRelateDb } from './relateDb';
import { OPS_RPCS, OPS_TABLES } from './relateSchema';

/**
 * The application's database client, in two parts. The core (news, plans, evidence, decisions, briefings, memory, feedback, actions) is always
 * Relate, through the adapter in relateDb.ts. Operational data (see OPS_TABLES) is Postgres with STORAGE=supabase, or Relate too with
 * STORAGE=relate. This is the one place the adapter is presented as a SupabaseClient: it implements the part of the query builder this API uses.
 * Service role: authorization is enforced in the API layer, never trusted from the client.
 */
export function routeClient(core: Pick<SupabaseClient, 'from' | 'rpc'>, ops: Pick<SupabaseClient, 'from' | 'rpc'>): SupabaseClient {
  return {
    from: (table: string) => (OPS_TABLES.has(table) ? ops : core).from(table),
    rpc: (name: string, args?: Record<string, unknown>) => (OPS_RPCS.has(name) ? ops : core).rpc(name, args),
  } as unknown as SupabaseClient;
}

const opsInRelate = env.STORAGE === 'relate';
const relate = createRelateDb(undefined, { opsOutside: !opsInRelate }) as unknown as SupabaseClient;
export const supabase: SupabaseClient = routeClient(
  relate,
  opsInRelate ? relate : createClient(env.SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false, autoRefreshToken: false } }),
);

interface DbResult<T> {
  data: T | null;
  error: { message: string; code?: string } | null;
}

export function unwrap<T>(operation: string, result: DbResult<T>): T {
  if (result.error) throw errors.database(operation, `${result.error.code ?? ''} ${result.error.message}`.trim());
  if (result.data === null) throw errors.database(operation, 'no data returned');
  return result.data;
}

export function unwrapMaybe<T>(operation: string, result: DbResult<T>): T | null {
  if (result.error) throw errors.database(operation, `${result.error.code ?? ''} ${result.error.message}`.trim());
  return result.data;
}

export function unwrapVoid(operation: string, result: { error: { message: string; code?: string } | null }): void {
  if (result.error) throw errors.database(operation, `${result.error.code ?? ''} ${result.error.message}`.trim());
}

// Calls a Postgres function that returns a set of rows. Row shape is asserted by the caller.
export async function rpcRows<T>(fn: string, args: Record<string, unknown>): Promise<T[]> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw errors.database(fn, `${error.code ?? ""} ${error.message}`.trim());
  return (data ?? []) as T[];
}

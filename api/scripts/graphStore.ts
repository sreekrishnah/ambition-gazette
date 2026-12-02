import fs from 'fs';
import os from 'os';
import path from 'path';

/**
 * The committed demo store. The graph:* scripts use this instead of RELATE_DATABASE_PATH, which is the running app's
 * own store (and is usually set by api/.env). Override with RELATE_GRAPH_STORE. Import this module first.
 */
export const GRAPH_STORE = process.env.RELATE_GRAPH_STORE ?? path.resolve(__dirname, '../../graph-store');
process.env.RELATE_DATABASE_PATH = GRAPH_STORE;

/**
 * Points the process at a disposable copy of the store and returns its path. Opening a Relate directory writable
 * checkpoints new Parquet files when it closes, and a fresh clone cannot be opened read-only, so querying scripts
 * work on a copy and leave the committed store untouched.
 */
export function useScratchCopy(): string {
  const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'ambition-graph-'));
  fs.cpSync(GRAPH_STORE, copy, { recursive: true, filter: (p) => !/[\\/](\.cypherlite\.|wal([\\/]|$))/.test(p) });
  process.env.RELATE_DATABASE_PATH = copy;
  process.on('exit', () => { try { fs.rmSync(copy, { recursive: true, force: true }); } catch { /* best effort */ } });
  return copy;
}

import fs from 'fs';
import path from 'path';
import {
  Database,
  Connection,
  Result,
  Row,
  ParamValue,
  Stats,
  RelateError,
} from '@relate/relate';

export {
  Database,
  Connection,
  Result,
  Row,
  ParamValue,
  Stats,
  RelateError,
};

/**
 * Canonical Reality Graph Schema Definitions.
 * Mandatory Relationship Directions:
 *   Founder       -[:PURSUES]->       Ambition
 *   Ambition      -[:DEPENDS_ON]->    Assumption
 *   Assumption    -[:COVERS]->        MarketFactor
 *   Development   -[:AFFECTS]->       MarketFactor
 *   Development   -[:PART_OF]->       Story
 *   Development   -[:CITED_BY]->      Source
 *   MarketFactor  -[:PROPAGATES_TO]-> MarketFactor
 */
export const GRAPH_LABELS = {
  FOUNDER: 'Founder',
  AMBITION: 'Ambition',
  ASSUMPTION: 'Assumption',
  MARKET_FACTOR: 'MarketFactor',
  DEVELOPMENT: 'Development',
  STORY: 'Story',
  SOURCE: 'Source',
  ACTION: 'Action',
  SUGGESTION: 'Suggestion',
  MEMORY: 'Memory',
} as const;

export const GRAPH_RELATIONSHIPS = {
  PURSUES: 'PURSUES',
  DEPENDS_ON: 'DEPENDS_ON',
  COVERS: 'COVERS',
  AFFECTS: 'AFFECTS',
  PART_OF: 'PART_OF',
  CITED_BY: 'CITED_BY',
  PROPAGATES_TO: 'PROPAGATES_TO',
  SUGGESTS: 'SUGGESTS',
} as const;

export interface RelateHealth {
  ok: boolean;
  status: 'healthy' | 'unhealthy';
  uri: string;
  isMemory: boolean;
  nodeCount: number;
  relationshipCount: number;
  elapsedMs: number;
  error?: string;
}

export interface RelateOptions {
  dbPath?: string;
  readOnly?: boolean;
}

let nativeCloseFn: ((dbHandle: unknown) => number) | null = null;
let nativeDisconnectFn: ((connHandle: unknown) => number) | null = null;

export function getNativeCloseFns() {
  if (nativeCloseFn && nativeDisconnectFn) {
    return { nativeClose: nativeCloseFn, nativeDisconnect: nativeDisconnectFn };
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const koffi = require('koffi');
    const key = `${process.platform}-${process.arch}`;
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const pkgDir = path.dirname(require.resolve(`@relate/relate-${key}/package.json`));
    const libName =
      process.platform === 'win32'
        ? 'relate_ffi.dll'
        : process.platform === 'darwin'
        ? 'librelate_ffi.dylib'
        : 'librelate_ffi.so';
    const libPath = path.join(pkgDir, 'lib', libName);
    const lib = koffi.load(libPath);
    nativeCloseFn = lib.func('int relate_database_close(void *db)');
    nativeDisconnectFn = lib.func('int relate_disconnect(void *conn)');
  } catch {
    // fallback if platform library resolution is bypassed
  }
  return { nativeClose: nativeCloseFn, nativeDisconnect: nativeDisconnectFn };
}

/**
 * Resolves the database storage URI.
 * - ':memory:' for ephemeral in-memory storage.
 * - Absolute or relative directory path for persistent storage.
 */
export function resolveRelatePath(configuredPath?: string): string {
  const p = configuredPath ?? process.env.RELATE_DATABASE_PATH ?? 'data/reality';
  if (p === ':memory:') return ':memory:';
  return path.isAbsolute(p) ? p : path.resolve(process.cwd(), p);
}

/**
 * RelateService manages the embedded Relate database connection and queries.
 */
export class RelateService {
  private db: Database | null = null;
  private conn: Connection | null = null;
  private currentUri: string;
  private readOnly: boolean;

  constructor(options?: RelateOptions) {
    this.currentUri = resolveRelatePath(options?.dbPath);
    this.readOnly = Boolean(options?.readOnly);
    this.open();
  }

  private open(): void {
    if (this.currentUri !== ':memory:') {
      // Ensure the parent directory exists for directory-based persistence
      const parentDir = path.dirname(this.currentUri);
      if (!fs.existsSync(parentDir)) {
        fs.mkdirSync(parentDir, { recursive: true });
      }
    }

    try {
      this.db = Database.open(this.currentUri, { readOnly: this.readOnly });
    } catch (err) {
      this.db = null;
      this.conn = null;
      throw new Error(`Failed to open Relate database at "${this.currentUri}": ${(err as Error).message}`);
    }

    try {
      this.conn = this.db.connect('neo4j');
    } catch (err) {
      // Release database handle immediately if connect fails to avoid holding directory locks
      const { nativeClose } = getNativeCloseFns();
      const dbHandle = (this.db as unknown as { handle?: unknown })?.handle;
      if (dbHandle && nativeClose) {
        try {
          nativeClose(dbHandle);
        } catch {
          // ignore error during rollback close
        }
      }
      this.db = null;
      this.conn = null;
      throw new Error(`Failed to connect to Relate database at "${this.currentUri}": ${(err as Error).message}`);
    }
  }

  public getDatabase(): Database {
    if (!this.db) throw new Error('Relate database is not open.');
    return this.db;
  }

  public getConnection(): Connection {
    if (!this.conn) throw new Error('Relate connection is not active.');
    return this.conn;
  }

  public getUri(): string {
    return this.currentUri;
  }

  public isMemory(): boolean {
    return this.currentUri === ':memory:';
  }

  /**
   * Minimal health check for graph availability.
   * Runs a lightweight ping query and gathers node/relationship counts.
   */
  public async healthCheck(): Promise<RelateHealth> {
    const start = Date.now();
    try {
      const conn = this.getConnection();
      // Parameterized ping query
      const pingResult = conn.query('RETURN $val AS alive', { val: 1 });
      const alive = pingResult.rows?.[0]?.alive === 1;

      if (!alive) {
        return {
          ok: false,
          status: 'unhealthy',
          uri: this.currentUri,
          isMemory: this.isMemory(),
          nodeCount: 0,
          relationshipCount: 0,
          elapsedMs: Date.now() - start,
          error: 'Health check query did not return expected result.',
        };
      }

      // Count nodes and relationships
      // Two counts, not one query: matching nodes and relationships together multiplies them and exhausts memory on a real store.
      const nodeCount = Number(conn.query('MATCH (n) RETURN count(n) AS n').rows?.[0]?.n ?? 0);
      const relationshipCount = Number(conn.query('MATCH ()-[r]->() RETURN count(r) AS n').rows?.[0]?.n ?? 0);

      return {
        ok: true,
        status: 'healthy',
        uri: this.currentUri,
        isMemory: this.isMemory(),
        nodeCount,
        relationshipCount,
        elapsedMs: Date.now() - start,
      };
    } catch (err) {
      return {
        ok: false,
        status: 'unhealthy',
        uri: this.currentUri,
        isMemory: this.isMemory(),
        nodeCount: 0,
        relationshipCount: 0,
        elapsedMs: Date.now() - start,
        error: (err as Error).message,
      };
    }
  }

  /**
   * Execute a synchronous parameterized read query.
   * Never accepts unvalidated user-crafted Cypher.
   */
  public query<T = Row>(cypher: string, params?: Record<string, ParamValue>): T[] {
    const conn = this.getConnection();
    const result = conn.query(cypher, params);
    return result.rows as T[];
  }

  /**
   * Execute an asynchronous parameterized read query.
   */
  public async queryAsync<T = Row>(cypher: string, params?: Record<string, ParamValue>): Promise<T[]> {
    const conn = this.getConnection();
    const result = await conn.queryAsync(cypher, params);
    return result.rows as T[];
  }

  /**
   * Execute a parameterized write statement with mutation stats.
   */
  public executeWrite(cypher: string, params?: Record<string, ParamValue>): { rows: Row[]; stats: Stats } {
    const conn = this.getConnection();
    const result = conn.query(cypher, params);
    return {
      rows: result.rows,
      stats: result.stats,
    };
  }

  /**
   * Run operations within an isolated transaction on a dedicated connection.
   * Commits if successful; automatically rolls back on error.
   * Dedicated connection is safely closed after commit/rollback, preventing
   * transaction collision across concurrent asynchronous requests.
   */
  public transaction<T>(fn: (tx: { query: (cypher: string, params?: Record<string, ParamValue>) => Result }) => T): T {
    const db = this.getDatabase();
    const txConn = db.connect('neo4j');
    const { nativeDisconnect } = getNativeCloseFns();

    txConn.begin();
    try {
      const result = fn({
        query: (cypher: string, params?: Record<string, ParamValue>) => txConn.query(cypher, params),
      });

      // Synchronous protection: reject Promise-returning callbacks to prevent premature commit/disconnect
      if (
        result instanceof Promise ||
        (result !== null && typeof result === 'object' && typeof (result as { then?: unknown }).then === 'function')
      ) {
        try {
          txConn.rollback();
        } catch {
          // ignore rollback error on rejected async callback
        }
        throw new Error(
          'transaction() only accepts synchronous callbacks. Do not pass an async or Promise-returning callback to transaction().'
        );
      }

      txConn.commit();
      return result;
    } catch (err) {
      try {
        txConn.rollback();
      } catch {
        // preserve original error
      }
      throw err;
    } finally {
      try {
        const handle = (txConn as unknown as { handle?: unknown })?.handle;
        if (handle && nativeDisconnect) {
          nativeDisconnect(handle);
        }
      } catch {
        // clean up without throwing in finally
      }
    }
  }

  /**
   * Flush pending WAL changes to disk (checkpoint).
   */
  public checkpoint(): void {
    if (this.db && !this.readOnly && !this.isMemory()) {
      this.db.checkpoint();
    }
  }

  /**
   * Closes connection and database, releasing locks and FFI resources.
   */
  public close(): void {
    if (this.db) {
      try {
        this.checkpoint();
      } catch {
        // ignore checkpoint error on close
      }
      try {
        const { nativeClose, nativeDisconnect } = getNativeCloseFns();
        const connHandle = (this.conn as unknown as { handle?: unknown })?.handle;
        if (connHandle && nativeDisconnect) {
          nativeDisconnect(connHandle);
        }
        const dbHandle = (this.db as unknown as { handle?: unknown })?.handle;
        if (dbHandle && nativeClose) {
          nativeClose(dbHandle);
        }
      } catch {
        // preserve clean shutdown
      }
      this.conn = null;
      this.db = null;
    }
  }
}

let instance: RelateService | null = null;

/**
 * Initializes the Relate singleton.
 * Prevents multiple concurrent writable handles on the same store.
 */
export function initRelate(options?: RelateOptions): RelateService {
  const targetUri = resolveRelatePath(options?.dbPath);

  if (instance) {
    if (instance.getUri() === targetUri) {
      return instance;
    }
    // If switching target URI (e.g. in test suites), safely close previous instance first
    instance.close();
    instance = null;
  }

  instance = new RelateService(options);
  return instance;
}

/**
 * Returns the active RelateService singleton.
 * Lazily initializes with default configuration if not already initialized.
 */
export function getRelate(): RelateService {
  if (!instance) {
    instance = new RelateService();
  }
  return instance;
}

/**
 * Closes and resets the Relate singleton.
 */
export function closeRelate(): void {
  if (instance) {
    instance.close();
    instance = null;
  }
}

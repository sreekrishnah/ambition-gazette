import crypto from 'crypto';
import { EMBEDDING_DIMENSIONS } from '../config/env';
import { getRelate, ParamValue, RelateService } from './relate';
import { Column, referencing, Row, TABLES, TableDef } from './relateSchema';

/**
 * Relate as the application's only database (`STORAGE=relate`).
 *
 * Every table in relateSchema.ts is a node label (`Tbl_<table>`) and every row a node, so plans, evidence, reports, memory and usage limits
 * live in the same Relate store as the reality graph. This module offers the small slice of Supabase's query builder the API uses
 * (select with embedded joins, filters, order, limit, insert, update, upsert, delete, single, rpc), so one code path serves both storages.
 * It enforces what Postgres did: defaults, not-null, enums, checks, foreign keys with their delete behaviour, unique keys and the append-only tables,
 * answering with the same error codes (23502, 23503, 23505, 23514, P0001).
 * Every operation runs synchronously, so each is atomic with respect to the others; writes run in a Relate transaction and roll back whole on error.
 *
 * Limits, stated plainly: a filter other than equality is evaluated in memory after the rows of that table are read, which is fine at
 * the scale of one deployment and not for millions of rows; Relate allows one writer, so run one API process against a store.
 */

type Exec = (cypher: string, params?: Record<string, ParamValue>) => Array<Record<string, unknown>>;

class PgError extends Error {
  constructor(message: string, readonly code: string) {
    super(message);
  }
}

const nowIso = (): string => new Date().toISOString();
/** The calendar date in India, which is how daily limits are counted (Postgres: current_ist_date()). */
const istToday = (): string => new Date(Date.now() + 19_800_000).toISOString().slice(0, 10);

// ---------------------------------------------------------------------------------------------------------------------
// Values
// ---------------------------------------------------------------------------------------------------------------------

function parseVector(value: unknown): number[] | null {
  if (value === null || value === undefined) return null;
  const list = typeof value === 'string' ? (JSON.parse(value) as unknown) : value;
  if (!Array.isArray(list) || list.some((x) => typeof x !== 'number')) throw new PgError('vector must be a list of numbers', '22P02');
  if (list.length !== EMBEDDING_DIMENSIONS) throw new PgError(`expected ${EMBEDDING_DIMENSIONS} dimensions, not ${list.length}`, '22000');
  return list as number[];
}

/** Brings an input value to the one form it is stored and compared in. */
function normalize(table: string, col: Column, value: unknown): unknown {
  if (value === null || value === undefined) return null;
  const bad = (): never => {
    throw new PgError(`invalid input for column "${col.name}" of relation "${table}"`, '22P02');
  };
  switch (col.type) {
    case 't': {
      const d = new Date(value as string | number | Date);
      if (Number.isNaN(d.getTime())) bad();
      return d.toISOString();
    }
    case 'd': {
      const s = String(value).slice(0, 10);
      return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : bad();
    }
    case 'n': {
      const n = typeof value === 'number' ? value : Number(value);
      return Number.isFinite(n) ? n : bad();
    }
    case 'b':
      return typeof value === 'boolean' ? value : bad();
    case 'u':
    case 's':
      return typeof value === 'string' ? value : typeof value === 'number' || typeof value === 'boolean' ? String(value) : bad();
    case 'v':
      return parseVector(value);
    case 'j':
      return value;
  }
}

function defaultFor(col: Column): unknown {
  if (col.default === 'now') return nowIso();
  if (col.default === 'uuid') return crypto.randomUUID();
  if (Array.isArray(col.default)) return [];
  if (col.default && typeof col.default === 'object') return {};
  return col.default ?? null;
}

/** What goes into a node property: JSON text for documents and lists, nothing for null, vectors are set separately. */
function storedValue(col: Column, value: unknown): unknown {
  if (value === null || value === undefined) return null;
  return col.type === 'j' ? JSON.stringify(value) : value;
}

function decode(col: Column, stored: unknown): unknown {
  if (stored === null || stored === undefined) return null;
  if (col.type === 'j') return typeof stored === 'string' ? (JSON.parse(stored) as unknown) : stored;
  if (col.type === 'v') return (stored as { values?: number[] }).values ?? null;
  return stored;
}

const pkOf = (def: TableDef, row: Row): string => def.pk.map((c) => String(row[c])).join('|');

function toRow(def: TableDef, props: Record<string, unknown>): Row {
  const row: Row = {};
  for (const col of def.columns.values()) row[col.name] = decode(col, props[col.name]);
  return row;
}

function column(def: TableDef, name: string): Column {
  const col = def.columns.get(name);
  if (!col) throw new PgError(`column ${def.name}.${name} does not exist`, '42703');
  return col;
}

// ---------------------------------------------------------------------------------------------------------------------
// Reading and writing nodes
// ---------------------------------------------------------------------------------------------------------------------

const SCALAR = new Set(['u', 's', 't', 'd', 'n', 'b']);

/** Rows of one table whose columns equal one of the given values; other filters are applied by the caller. */
function load(def: TableDef, exec: Exec, equals: Array<[string, unknown[]]> = []): Row[] {
  const params: Record<string, ParamValue> = {};
  const where: string[] = [];
  let match = `(r:${def.label})`;
  equals.forEach(([name, values], i) => {
    const col = column(def, name);
    if (!SCALAR.has(col.type) || values.some((v) => v === null || v === undefined)) return;
    if (values.length === 0) return;
    if (def.pk.length === 1 && def.pk[0] === name && values.length === 1) {
      match = `(r:${def.label} {_pk: $pk})`;
      params.pk = String(values[0]);
    } else {
      params[`p${i}`] = values as ParamValue;
      where.push(`r.${name} IN $p${i}`);
    }
  });
  const rows = exec(`MATCH ${match} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} RETURN properties(r) AS p`, params);
  return rows.map((r) => toRow(def, r.p as Record<string, unknown>));
}

function storedProps(def: TableDef, row: Row, only?: Iterable<string>): { props: Record<string, ParamValue>; vectors: Array<[string, number[] | null]> } {
  const props: Record<string, ParamValue> = {};
  const vectors: Array<[string, number[] | null]> = [];
  for (const name of only ?? def.columns.keys()) {
    const col = def.columns.get(name)!;
    if (col.type === 'v') vectors.push([name, (row[name] as number[] | null) ?? null]);
    else props[name] = storedValue(col, row[name]) as ParamValue;
  }
  return { props, vectors };
}

function writeVectors(def: TableDef, pk: string, vectors: Array<[string, number[] | null]>, exec: Exec): void {
  for (const [name, vector] of vectors) {
    if (vector === null) exec(`MATCH (r:${def.label} {_pk: $pk}) SET r.${name} = null`, { pk });
    else exec(`MATCH (r:${def.label} {_pk: $pk}) SET r.${name} = vector($v, ${EMBEDDING_DIMENSIONS}, FLOAT32)`, { pk, v: vector });
  }
}

/** Throws the Postgres-style error if the row breaks a constraint. `self` is the row's own primary key when it already exists. */
function validate(def: TableDef, row: Row, exec: Exec, self?: string): void {
  for (const col of def.columns.values()) {
    if (col.notNull && row[col.name] === null) {
      throw new PgError(`null value in column "${col.name}" of relation "${def.name}" violates not-null constraint`, '23502');
    }
  }
  for (const [name, allowed] of Object.entries(def.enums)) {
    const v = row[name];
    if (v !== null && !allowed.includes(v as string)) {
      throw new PgError(`new row for relation "${def.name}" violates check constraint "${def.name}_${name}_check"`, '23514');
    }
  }
  for (const check of def.checks) {
    const failed = check(row);
    if (failed) throw new PgError(`new row for relation "${def.name}" violates check constraint "${failed}"`, '23514');
  }
  for (const [name, fk] of def.fks) {
    const v = row[name];
    if (v === null) continue;
    const target = TABLES.get(fk.table)!;
    if (load(target, exec, [[target.pk[0], [v]]]).length === 0) {
      throw new PgError(`insert or update on table "${def.name}" violates foreign key constraint on "${name}"`, '23503');
    }
  }
  const keys = [{ cols: def.pk }, ...def.unique];
  for (const key of keys) {
    if ('when' in key && key.when && !key.when(row)) continue;
    if (key.cols.some((c) => row[c] === null)) continue;
    const clash = load(def, exec, key.cols.map((c): [string, unknown[]] => [c, [row[c]]])).some(
      (other) => pkOf(def, other) !== self && key.cols.every((c) => other[c] === row[c]) && (!('when' in key) || !key.when || key.when(other)),
    );
    if (clash) throw new PgError(`duplicate key value violates unique constraint on ${def.name} (${key.cols.join(', ')})`, '23505');
  }
}

function insertRow(def: TableDef, input: Row, exec: Exec): Row {
  const row: Row = {};
  for (const name of Object.keys(input)) column(def, name);
  for (const col of def.columns.values()) {
    row[col.name] = input[col.name] === undefined ? normalize(def.name, col, defaultFor(col)) : normalize(def.name, col, input[col.name]);
  }
  validate(def, row, exec);
  const { props, vectors } = storedProps(def, row);
  const pk = pkOf(def, row);
  exec(`CREATE (r:${def.label}) SET r += $props, r._pk = $pk`, { props: dropNulls(props), pk });
  writeVectors(def, pk, vectors.filter(([, v]) => v !== null), exec);
  return row;
}

function dropNulls(props: Record<string, ParamValue>): Record<string, ParamValue> {
  return Object.fromEntries(Object.entries(props).filter(([, v]) => v !== null && v !== undefined)) as Record<string, ParamValue>;
}

function updateRow(def: TableDef, existing: Row, patch: Row, exec: Exec): Row {
  if (def.appendOnly) throw new PgError(`${def.name} history is append-only`, 'P0001');
  const changed: Row = {};
  for (const name of Object.keys(patch)) changed[name] = normalize(def.name, column(def, name), patch[name]);
  const merged: Row = { ...existing, ...changed };
  const pk = pkOf(def, existing);
  validate(def, merged, exec, pk);
  const { props, vectors } = storedProps(def, merged, Object.keys(changed));
  exec(`MATCH (r:${def.label} {_pk: $pk}) SET r += $props`, { pk, props });
  writeVectors(def, pk, vectors, exec);
  return merged;
}

function deleteRow(def: TableDef, row: Row, exec: Exec): void {
  if (def.appendOnly) throw new PgError(`${def.name} history is append-only`, 'P0001');
  const pkValue = row[def.pk[0]];
  for (const ref of referencing(def.name)) {
    const children = load(ref.table, exec, [[ref.column, [pkValue]]]).filter((c) => c[ref.column] === pkValue);
    if (children.length === 0) continue;
    if (ref.onDelete === 'restrict') {
      throw new PgError(`update or delete on table "${def.name}" violates foreign key constraint on "${ref.table.name}"`, '23503');
    }
    for (const child of children) {
      if (ref.onDelete === 'cascade') deleteRow(ref.table, child, exec);
      else updateRow(ref.table, child, { [ref.column]: null }, exec);
    }
  }
  exec(`MATCH (r:${def.label} {_pk: $pk}) DETACH DELETE r`, { pk: pkOf(def, row) });
}

// ---------------------------------------------------------------------------------------------------------------------
// Filters
// ---------------------------------------------------------------------------------------------------------------------

type Op = 'eq' | 'neq' | 'gt' | 'gte' | 'lt' | 'lte' | 'in' | 'is';
type Cond = { kind: 'cond'; col: string; op: Op; value: unknown };
type Filter = Cond | { kind: 'or' | 'and'; items: Filter[] } | { kind: 'not'; item: Filter };

const OPS: ReadonlySet<string> = new Set(['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'in', 'is']);

function path(row: Row, col: string): unknown {
  let value: unknown = row;
  for (const part of col.split('.')) {
    if (value === null || typeof value !== 'object') return null;
    value = (value as Record<string, unknown>)[part] ?? null;
  }
  return value;
}

/** A filter value in the same form the column is stored in (a timestamp is compared as an instant, not as text). */
function coerce(def: TableDef, col: string, value: unknown): unknown {
  if (value === null || col.includes('.')) return value;
  const c = column(def, col);
  if (Array.isArray(value)) return value.map((v) => normalize(def.name, c, v));
  return c.type === 'j' || c.type === 'v' ? value : normalize(def.name, c, value);
}

function cond(def: TableDef, col: string, op: string, value: unknown): Cond {
  if (!OPS.has(op)) throw new PgError(`operator ${op} is not supported`, '0A000');
  if (!col.includes('.')) column(def, col);
  return { kind: 'cond', col, op: op as Op, value: op === 'is' ? value : coerce(def, col, value) };
}

function test(node: Filter, row: Row): boolean {
  switch (node.kind) {
    case 'or':
      return node.items.some((n) => test(n, row));
    case 'and':
      return node.items.every((n) => test(n, row));
    case 'not':
      return !test(node.item, row);
    case 'cond': {
      const a = path(row, node.col);
      const b = node.value;
      if (node.op === 'is') return b === null ? a === null : a === b;
      if (a === null) return false;
      switch (node.op) {
        case 'eq':
          return a === b;
        case 'neq':
          return a !== b;
        case 'in':
          return (b as unknown[]).includes(a);
        case 'gt':
          return (a as number | string) > (b as number | string);
        case 'gte':
          return (a as number | string) >= (b as number | string);
        case 'lt':
          return (a as number | string) < (b as number | string);
        case 'lte':
          return (a as number | string) <= (b as number | string);
      }
    }
  }
  return false;
}

/** Splits at commas that are not inside parentheses. */
function splitTop(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = '';
  for (const ch of text) {
    if (ch === '(') depth += 1;
    if (ch === ')') depth -= 1;
    if (ch === ',' && depth === 0) {
      parts.push(current);
      current = '';
    } else current += ch;
  }
  if (current.trim()) parts.push(current);
  return parts.map((p) => p.trim());
}

/** PostgREST's or() syntax: "a.gte.1,and(b.is.null,c.lt.2)". */
function parseOr(def: TableDef, text: string): Filter {
  const parse = (part: string): Filter => {
    const group = /^and\((.*)\)$/.exec(part);
    if (group) return { kind: 'and', items: splitTop(group[1]).map(parse) };
    const m = /^([\w.]+)\.(\w+)\.(.*)$/.exec(part);
    if (!m) throw new PgError(`cannot read filter "${part}"`, 'PGRST100');
    const value = m[2] === 'is' ? (m[3] === 'null' ? null : m[3] === 'true') : m[3];
    return cond(def, m[1], m[2], value);
  };
  return { kind: 'or', items: splitTop(text).map(parse) };
}

// ---------------------------------------------------------------------------------------------------------------------
// Select lists with embedded tables
// ---------------------------------------------------------------------------------------------------------------------

interface Embed {
  key: string;
  rel: string;
  inner: boolean;
  select: Select;
}
interface Select {
  all: boolean;
  columns: string[];
  embeds: Embed[];
}

function parseSelect(text: string | undefined): Select {
  const out: Select = { all: !text || text.trim() === '*' || text.trim() === '', columns: [], embeds: [] };
  if (out.all && (!text || text.trim() !== '*')) return out;
  for (const part of splitTop(text ?? '*')) {
    if (part === '*') {
      out.all = true;
      continue;
    }
    const m = /^(?:(\w+):)?(\w+)(!inner)?\((.*)\)$/.exec(part);
    if (m) out.embeds.push({ key: m[1] ?? m[2], rel: m[2], inner: Boolean(m[3]), select: parseSelect(m[4]) });
    else out.columns.push(part);
  }
  return out;
}

interface Relation {
  target: TableDef;
  /** forward: this table's foreign key column points at the target; reverse: the target's column points here. */
  forward: boolean;
  column: string;
  single: boolean;
}

function relationTo(def: TableDef, rel: string): Relation {
  const viaColumn = def.fks.get(rel);
  if (viaColumn) return { target: TABLES.get(viaColumn.table)!, forward: true, column: rel, single: true };
  const target = TABLES.get(rel);
  if (!target) throw new PgError(`could not find a relationship between "${def.name}" and "${rel}"`, 'PGRST200');
  const forward = [...def.fks].find(([, fk]) => fk.table === rel);
  if (forward) return { target, forward: true, column: forward[0], single: true };
  const back = [...target.fks].find(([, fk]) => fk.table === def.name);
  if (!back) throw new PgError(`could not find a relationship between "${def.name}" and "${rel}"`, 'PGRST200');
  const unique = target.unique.some((u) => !u.when && u.cols.length === 1 && u.cols[0] === back[0]);
  return { target, forward: false, column: back[0], single: unique };
}

/** Attaches each embedded table to the rows (one batched read per embed), dropping rows an inner embed does not match. */
function embed(def: TableDef, rows: Row[], select: Select, exec: Exec): Row[] {
  let result = rows;
  for (const e of select.embeds) {
    const rel = relationTo(def, e.rel);
    const keys = [...new Set(result.map((r) => (rel.forward ? r[rel.column] : r[def.pk[0]])).filter((v) => v !== null))];
    const found = keys.length ? load(rel.target, exec, [[rel.forward ? rel.target.pk[0] : rel.column, keys]]) : [];
    const nested = e.select.embeds.length ? embed(rel.target, found, e.select, exec) : found;
    const byKey = new Map<unknown, Row[]>();
    for (const t of nested) {
      const k = rel.forward ? t[rel.target.pk[0]] : t[rel.column];
      byKey.set(k, [...(byKey.get(k) ?? []), t]);
    }
    result = result
      .map((r) => {
        const matches = byKey.get(rel.forward ? r[rel.column] : r[def.pk[0]]) ?? [];
        return { ...r, [e.key]: rel.forward || rel.single ? (matches[0] ?? null) : matches };
      })
      .filter((r) => !e.inner || (Array.isArray(r[e.key]) ? (r[e.key] as unknown[]).length > 0 : r[e.key] !== null));
  }
  return result;
}

/** Postgres returns a vector as JSON text, and callers parse it that way. */
const shown = (col: Column, value: unknown): unknown => (col.type === 'v' && Array.isArray(value) ? JSON.stringify(value) : value);

function project(def: TableDef, row: Row, select: Select): Row {
  const out: Row = {};
  if (select.all) for (const name of def.columns.keys()) out[name] = shown(def.columns.get(name)!, row[name]);
  for (const name of select.columns) out[name] = shown(column(def, name), row[name]);
  for (const e of select.embeds) {
    const rel = relationTo(def, e.rel);
    const value = row[e.key];
    out[e.key] = Array.isArray(value)
      ? value.map((v) => project(rel.target, v as Row, e.select))
      : value === null || value === undefined
        ? null
        : project(rel.target, value as Row, e.select);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// The query builder
// ---------------------------------------------------------------------------------------------------------------------

interface Result {
  data: unknown;
  error: { message: string; code: string } | null;
  count?: number | null;
}

interface Order {
  col: string;
  ascending: boolean;
  nullsFirst: boolean;
}

type Mutation = 'insert' | 'update' | 'upsert' | 'delete';

class Query implements PromiseLike<Result> {
  private mutation: Mutation | null = null;
  private payload: Row[] = [];
  private select_: string | undefined;
  private returning = false;
  private head = false;
  private wantCount = false;
  private filters: Filter[] = [];
  private orders: Order[] = [];
  private limit_: number | null = null;
  private shape: 'many' | 'single' | 'maybe' = 'many';
  private conflict: string[] | null = null;
  private ignoreDuplicates = false;
  private deferred: PgError | null = null;

  constructor(
    private readonly def: TableDef,
    private readonly service: () => RelateService,
  ) {}

  private add(fn: () => Filter): this {
    try {
      this.filters.push(fn());
    } catch (err) {
      this.deferred ??= err instanceof PgError ? err : null;
      if (!this.deferred) throw err;
    }
    return this;
  }

  select(columns?: string, options?: { count?: 'exact' | 'planned' | 'estimated'; head?: boolean }): this {
    if (this.mutation) this.returning = true;
    this.select_ = columns;
    this.head = Boolean(options?.head);
    this.wantCount = Boolean(options?.count);
    return this;
  }
  insert(rows: Row | Row[]): this {
    this.mutation = 'insert';
    this.payload = Array.isArray(rows) ? rows : [rows];
    return this;
  }
  upsert(rows: Row | Row[], options?: { onConflict?: string; ignoreDuplicates?: boolean }): this {
    this.mutation = 'upsert';
    this.payload = Array.isArray(rows) ? rows : [rows];
    this.conflict = options?.onConflict ? options.onConflict.split(',').map((c) => c.trim()) : null;
    this.ignoreDuplicates = Boolean(options?.ignoreDuplicates);
    return this;
  }
  update(patch: Row): this {
    this.mutation = 'update';
    this.payload = [patch];
    return this;
  }
  delete(): this {
    this.mutation = 'delete';
    return this;
  }

  eq(col: string, value: unknown): this {
    return this.add(() => cond(this.def, col, 'eq', value));
  }
  neq(col: string, value: unknown): this {
    return this.add(() => cond(this.def, col, 'neq', value));
  }
  gt(col: string, value: unknown): this {
    return this.add(() => cond(this.def, col, 'gt', value));
  }
  gte(col: string, value: unknown): this {
    return this.add(() => cond(this.def, col, 'gte', value));
  }
  lt(col: string, value: unknown): this {
    return this.add(() => cond(this.def, col, 'lt', value));
  }
  lte(col: string, value: unknown): this {
    return this.add(() => cond(this.def, col, 'lte', value));
  }
  in(col: string, values: unknown[]): this {
    return this.add(() => cond(this.def, col, 'in', values));
  }
  is(col: string, value: unknown): this {
    return this.add(() => cond(this.def, col, 'is', value));
  }
  not(col: string, op: string, value: unknown): this {
    return this.add(() => ({ kind: 'not', item: cond(this.def, col, op, value) }));
  }
  match(values: Row): this {
    for (const [col, value] of Object.entries(values)) this.eq(col, value);
    return this;
  }
  or(text: string): this {
    return this.add(() => parseOr(this.def, text));
  }
  filter(col: string, op: string, value: unknown): this {
    return this.add(() => cond(this.def, col, op, value));
  }
  order(col: string, options?: { ascending?: boolean; nullsFirst?: boolean }): this {
    const ascending = options?.ascending ?? true;
    this.orders.push({ col, ascending, nullsFirst: options?.nullsFirst ?? !ascending });
    return this;
  }
  limit(n: number): this {
    this.limit_ = n;
    return this;
  }
  single(): this {
    this.shape = 'single';
    return this;
  }
  maybeSingle(): this {
    this.shape = 'maybe';
    return this;
  }
  /** Row types are asserted by the caller in Supabase's client; here the rows are plain objects either way. */
  returns(): this {
    return this;
  }

  then<A = Result, B = never>(onfulfilled?: ((value: Result) => A | PromiseLike<A>) | null, onrejected?: ((reason: unknown) => B | PromiseLike<B>) | null): Promise<A | B> {
    return Promise.resolve().then(() => this.run()).then(onfulfilled, onrejected);
  }

  private run(): Result {
    try {
      if (this.deferred) throw this.deferred;
      return this.execute();
    } catch (err) {
      if (err instanceof PgError) return { data: null, error: { message: err.message, code: err.code } };
      const message = err instanceof Error ? err.message : String(err);
      // Relate's own constraint (the node key) is a duplicate row to the caller.
      if (/uniqueness/i.test(message)) return { data: null, error: { message: `duplicate key value: ${message}`, code: '23505' } };
      throw err;
    }
  }

  private matching(exec: Exec): Row[] {
    const equals = this.filters.flatMap((f): Array<[string, unknown[]]> =>
      f.kind === 'cond' && !f.col.includes('.') && (f.op === 'eq' || f.op === 'in') && f.value !== null
        ? [[f.col, f.op === 'in' ? (f.value as unknown[]) : [f.value]]]
        : [],
    );
    const plain = this.filters.filter((f) => !(f.kind === 'cond' && f.col.includes('.')));
    const embedded = this.filters.filter((f) => !plain.includes(f));
    // An empty IN list matches nothing, whatever else is asked.
    if (equals.some(([, values]) => values.length === 0)) return [];
    let rows = load(this.def, exec, equals).filter((r) => plain.every((f) => test(f, r)));
    if (embedded.length || this.parsed().embeds.length) {
      const needed = parseSelect(this.select_);
      rows = embed(this.def, rows, needed, exec).filter((r) => embedded.every((f) => test(f, r)));
    }
    return rows;
  }

  private parsed(): Select {
    return parseSelect(this.select_);
  }

  private sorted(rows: Row[]): Row[] {
    if (this.orders.length === 0) return rows;
    for (const o of this.orders) if (!o.col.includes('.')) column(this.def, o.col);
    return [...rows].sort((a, b) => {
      for (const o of this.orders) {
        const x = path(a, o.col);
        const y = path(b, o.col);
        if (x === y) continue;
        if (x === null) return o.nullsFirst ? -1 : 1;
        if (y === null) return o.nullsFirst ? 1 : -1;
        const c = (x as number | string) < (y as number | string) ? -1 : 1;
        return o.ascending ? c : -c;
      }
      return 0;
    });
  }

  private shaped(rows: Row[], exec: Exec): Result {
    const select = this.parsed();
    const out = rows.map((r) => project(this.def, r, select));
    void exec;
    if (this.shape === 'many') return { data: out, error: null };
    if (out.length === 1) return { data: out[0], error: null };
    if (out.length === 0 && this.shape === 'maybe') return { data: null, error: null };
    return { data: null, error: { message: 'JSON object requested, multiple (or no) rows returned', code: 'PGRST116' } };
  }

  private execute(): Result {
    const relate = this.service();
    ensureSchema(relate);
    const read: Exec = (cypher, params) => relate.query(cypher, params) as Array<Record<string, unknown>>;

    if (!this.mutation) {
      let rows = this.sorted(this.matching(read));
      const total = rows.length;
      if (this.limit_ !== null) rows = rows.slice(0, this.limit_);
      if (this.head) return { data: null, error: null, count: total };
      const result = this.shaped(rows, read);
      return this.wantCount ? { ...result, count: total } : result;
    }

    const rows = relate.transaction((tx) => {
      const exec: Exec = (cypher, params) => tx.query(cypher, params).rows as Array<Record<string, unknown>>;
      return this.mutate(exec);
    });
    if (!this.returning) return { data: null, error: null };
    return this.shaped(this.limit_ !== null ? rows.slice(0, this.limit_) : rows, read);
  }

  private mutate(exec: Exec): Row[] {
    const def = this.def;
    switch (this.mutation) {
      case 'insert':
        return this.payload.map((p) => insertRow(def, p, exec));
      case 'upsert':
        return this.payload.flatMap((p) => {
          const on = this.conflict ?? def.pk;
          const keyed: Array<[string, unknown[]]> = on.map((c) => [c, [coerce(def, c, p[c])]]);
          const existing = keyed.every(([, v]) => v[0] !== null && v[0] !== undefined)
            ? load(def, exec, keyed).find((r) => on.every((c) => r[c] === coerce(def, c, p[c])))
            : undefined;
          if (!existing) return [insertRow(def, p, exec)];
          return this.ignoreDuplicates ? [] : [updateRow(def, existing, p, exec)];
        });
      case 'update':
        return this.matching(exec).map((r) => updateRow(def, r, this.payload[0], exec));
      case 'delete': {
        const rows = this.matching(exec);
        for (const r of rows) deleteRow(def, r, exec);
        return rows;
      }
      default:
        return [];
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Schema and functions
// ---------------------------------------------------------------------------------------------------------------------

const STORY_INDEX = 'tbl_stories_embedding';
const prepared = new WeakSet<RelateService>();

/** Uniqueness on every row key and a vector index on stories. Idempotent; done once per store. */
function ensureSchema(relate: RelateService): void {
  if (prepared.has(relate)) return;
  for (const def of TABLES.values()) {
    relate.executeWrite(`CREATE CONSTRAINT ${def.label.toLowerCase()}_pk IF NOT EXISTS FOR (n:${def.label}) REQUIRE n._pk IS UNIQUE`);
  }
  relate.executeWrite(
    `CREATE VECTOR INDEX ${STORY_INDEX} IF NOT EXISTS FOR (n:Tbl_stories) ON n.embedding
     OPTIONS {indexConfig: {\`vector.dimensions\`: ${EMBEDDING_DIMENSIONS}, \`vector.similarity_function\`: 'cosine'}}`,
  );
  prepared.add(relate);
}

const cosine = (a: number[], b: number[]): number => {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na === 0 || nb === 0 ? 0 : dot / Math.sqrt(na * nb);
};

function nearest(rows: Row[], vector: number[], limit: number, keep: (r: Row) => boolean = () => true): Array<Row & { similarity: number }> {
  return rows
    .filter((r) => r.embedding !== null && keep(r))
    .map((r) => ({ ...r, similarity: cosine(r.embedding as number[], vector) }))
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, limit);
}

const pick = (row: Row, names: string[]): Row => Object.fromEntries(names.map((n) => [n, row[n]]));

function rpc(relate: RelateService, name: string, args: Record<string, unknown>): unknown {
  ensureSchema(relate);
  const read: Exec = (cypher, params) => relate.query(cypher, params) as Array<Record<string, unknown>>;
  const table = (n: string) => TABLES.get(n)!;
  const vector = () => parseVector(args.p_embedding) as number[];
  const limit = (fallback: number) => (typeof args.p_limit === 'number' ? args.p_limit : fallback);
  const since = typeof args.p_since === 'string' ? new Date(args.p_since).toISOString() : null;

  const run = <T>(fn: (exec: Exec) => T): T => relate.transaction((tx) => fn((c, p) => tx.query(c, p).rows as Array<Record<string, unknown>>));
  const keyOf = (userId: unknown, date: string): Array<[string, unknown[]]> => [['user_id', [userId]], ['usage_date', [date]]];
  const usage = (exec: Exec, userId: unknown, date: string) => load(table('daily_voice_usage'), exec, keyOf(userId, date))[0];

  switch (name) {
    case 'consume_daily_run':
      // Two refreshes per user per day (migration 008).
      return run((exec) => {
        const t = table('daily_pipeline_counter');
        const date = istToday();
        const row = load(t, exec, [['user_id', [args.p_user_id]], ['run_date', [date]]]).find((r) => r.user_id === args.p_user_id && r.run_date === date);
        if (!row) {
          insertRow(t, { user_id: args.p_user_id, run_date: date, run_count: 1, last_run_at: nowIso() }, exec);
          return true;
        }
        if ((row.run_count as number) >= 2) return false;
        updateRow(t, row, { run_count: (row.run_count as number) + 1, last_run_at: nowIso() }, exec);
        return true;
      });
    case 'consume_voice_session':
      return run((exec) => {
        const t = table('daily_voice_usage');
        const date = istToday();
        const row = usage(exec, args.p_user_id, date) ?? insertRow(t, { user_id: args.p_user_id, usage_date: date }, exec);
        if ((row.sessions as number) >= (args.p_session_limit as number)) return 'sessions';
        if ((row.tokens as number) >= (args.p_token_limit as number)) return 'tokens';
        updateRow(t, row, { sessions: (row.sessions as number) + 1 }, exec);
        return 'ok';
      });
    case 'refund_voice_session':
      run((exec) => {
        const row = usage(exec, args.p_user_id, istToday());
        if (row) updateRow(table('daily_voice_usage'), row, { sessions: Math.max(0, (row.sessions as number) - 1) }, exec);
      });
      return null;
    case 'add_voice_tokens':
      run((exec) => {
        const t = table('daily_voice_usage');
        const add = Math.max(0, args.p_tokens as number);
        const row = usage(exec, args.p_user_id, istToday());
        if (row) updateRow(t, row, { tokens: (row.tokens as number) + add }, exec);
        else insertRow(t, { user_id: args.p_user_id, usage_date: istToday(), tokens: add }, exec);
      });
      return null;
    case 'match_ambitions': {
      const now = nowIso();
      const rows = load(table('ambitions'), read, [['user_id', [args.p_user_id]]]);
      const keep = (r: Row) => r.status === 'active' && (r.expires_at === null || (r.expires_at as string) > now);
      return nearest(rows, vector(), limit(5), keep).map((r) => ({ ...pick(r, ['id', 'title', 'description', 'horizon', 'geography', 'priority']), similarity: r.similarity }));
    }
    case 'match_memory': {
      const now = nowIso();
      const rows = load(table('user_memory'), read, [['user_id', [args.p_user_id]]]);
      const keep = (r: Row) => r.status === 'active' && (r.valid_until === null || (r.valid_until as string) > now);
      return nearest(rows, vector(), limit(10), keep).map((r) => ({
        ...pick(r, ['id', 'memory_type', 'topic', 'content', 'strength', 'confidence', 'source', 'valid_until', 'structured_value']),
        similarity: r.similarity,
      }));
    }
    case 'match_developments': {
      const rows = load(table('developments'), read, args.p_story_id ? [['story_id', [args.p_story_id]]] : []);
      return nearest(rows, vector(), limit(5), (r) => since === null || (r.occurred_at !== null && (r.occurred_at as string) >= since)).map((r) => ({
        ...pick(r, ['id', 'story_id', 'headline', 'what_changed', 'occurred_at']),
        similarity: r.similarity,
      }));
    }
    case 'match_stories': {
      // Relate's vector index answers; its score is (1 + cosine) / 2, so convert to plain cosine. Ask for more than needed, since the filters apply after.
      const want = limit(5);
      const stories = table('stories');
      for (let k = want * 4; ; k *= 4) {
        const found = read(
          `CALL db.index.vector.queryNodes('${STORY_INDEX}', $k, $v) YIELD node, score RETURN properties(node) AS p, score ORDER BY score DESC`,
          { k, v: vector() },
        )
          .map((r): Row & { similarity: number } => ({ ...toRow(stories, r.p as Record<string, unknown>), similarity: 2 * Number(r.score) - 1 }))
          .filter((r) => r.status === 'active' && (since === null || (r.last_updated_at !== null && (r.last_updated_at as string) >= since)));
        if (found.length >= want || k > 100_000) {
          return found.slice(0, want).map((r) => ({ ...pick(r, ['id', 'title', 'summary', 'category', 'geography', 'last_updated_at']), similarity: r.similarity }));
        }
        if (read('MATCH (s:Tbl_stories) RETURN count(s) AS n')[0]?.n as number <= k) {
          return found.map((r) => ({ ...pick(r, ['id', 'title', 'summary', 'category', 'geography', 'last_updated_at']), similarity: r.similarity }));
        }
      }
    }
    default:
      throw new PgError(`function ${name} does not exist`, '42883');
  }
}

/** A Supabase-shaped client over the current Relate store. */
export function createRelateDb(service: () => RelateService = getRelate) {
  return {
    from(table: string): Query {
      const def = TABLES.get(table);
      if (!def) throw new PgError(`relation "${table}" does not exist`, '42P01');
      return new Query(def, service);
    },
    rpc(name: string, args: Record<string, unknown> = {}): PromiseLike<Result> {
      return Promise.resolve().then((): Result => {
        try {
          return { data: rpc(service(), name, args), error: null };
        } catch (err) {
          if (err instanceof PgError) return { data: null, error: { message: err.message, code: err.code } };
          throw err;
        }
      });
    },
  };
}

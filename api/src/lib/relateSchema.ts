/**
 * The application's tables as they exist in Relate when `STORAGE=relate`: each table is a node label (`Tbl_<name>`), each row a node.
 * This mirrors api/supabase/migrations/001 to 015 (after 006 dropped the unused tables), so the same code runs on either storage:
 * column types, defaults, foreign keys with their delete behaviour, unique keys (partial ones too), enum and check constraints,
 * and the two append-only tables. Keep it in step with the migrations when a column is added.
 */

export type Row = Record<string, unknown>;
/** u uuid, s text, t timestamptz, d date, n number, b boolean, j json or array, v vector(768). */
export type ColType = 'u' | 's' | 't' | 'd' | 'n' | 'b' | 'j' | 'v';

export interface Column {
  name: string;
  type: ColType;
  notNull: boolean;
  /** A literal, or 'now' / 'uuid' for values computed at insert. */
  default?: unknown;
}

export type OnDelete = 'cascade' | 'null' | 'restrict';

export interface UniqueKey {
  cols: string[];
  /** A partial unique index: the key only applies to rows this returns true for. */
  when?: (row: Row) => boolean;
}

/** A column that also becomes a relationship, so a row is connected to the graph and not only stored in it. */
export interface RowLink {
  col: string;
  type: string;
  /** Label of the node at the other end, and the property that holds `prefix + column value`. */
  target: string;
  key: 'id' | '_pk';
  prefix?: string;
  /** The relationship points from the target to the row. */
  reverse?: boolean;
}

export interface TableDef {
  name: string;
  label: string;
  pk: string[];
  columns: Map<string, Column>;
  fks: Map<string, { table: string; onDelete: OnDelete }>;
  unique: UniqueKey[];
  enums: Record<string, readonly string[]>;
  checks: Array<(row: Row) => string | null>;
  /** Rows may not be updated or deleted (a trigger in migration 012). */
  appendOnly: boolean;
  links: RowLink[];
}

interface Options {
  pk?: string[];
  /** column -> "table:onDelete" */
  fks?: Record<string, string>;
  unique?: Array<string[] | UniqueKey>;
  enums?: Record<string, readonly string[]>;
  checks?: Array<(row: Row) => string | null>;
  appendOnly?: boolean;
  links?: RowLink[];
}

const COLUMN = /^([a-z_0-9]+):([ustdnbjv])(!)?(?:=(.+))?$/;

function parseDefault(raw: string): unknown {
  if (raw === 'now' || raw === 'uuid') return raw;
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  if (raw === '[]') return [];
  if (raw === '{}') return {};
  if (/^-?\d+(\.\d+)?$/.test(raw)) return Number(raw);
  const quoted = /^'(.*)'$/.exec(raw);
  if (quoted) return quoted[1];
  throw new Error(`relateSchema: unreadable default ${raw}`);
}

/** Builds a table definition from the column shorthand; exported so the adapter tests can add a fixture table. */
export function table(name: string, columns: string, options: Options = {}): TableDef {
  const cols = new Map<string, Column>();
  for (const token of columns.split(/\s+/).filter(Boolean)) {
    const m = COLUMN.exec(token);
    if (!m) throw new Error(`relateSchema: bad column ${name}.${token}`);
    cols.set(m[1], { name: m[1], type: m[2] as ColType, notNull: m[3] === '!', default: m[4] === undefined ? undefined : parseDefault(m[4]) });
  }
  const fks = new Map<string, { table: string; onDelete: OnDelete }>();
  for (const [col, spec] of Object.entries(options.fks ?? {})) {
    const [target, onDelete] = spec.split(':');
    fks.set(col, { table: target, onDelete: onDelete as OnDelete });
  }
  const unique = (options.unique ?? []).map((u): UniqueKey => (Array.isArray(u) ? { cols: u } : u));
  return {
    name,
    label: `Tbl_${name}`,
    pk: options.pk ?? ['id'],
    columns: cols,
    fks,
    unique,
    enums: options.enums ?? {},
    checks: options.checks ?? [],
    appendOnly: options.appendOnly ?? false,
    links: options.links ?? [],
  };
}

const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const num = (v: unknown): number | null => (typeof v === 'number' ? v : null);

const ATTENTION = ['act', 'know', 'fyi'] as const;
const EFFECTS = ['challenges', 'supports', 'opportunity'] as const;

const DEFINITIONS: TableDef[] = [
  table('users', 'id:u=uuid email:s! full_name:s password_hash:s created_at:t=now updated_at:t=now email_alerts:b!=true', { unique: [['email']] }),

  // Ambitions are not a table: each is an Ambition node in the graph (services/ambitions.ts), and the tables below hang off it by an edge.

  table(
    'ambition_context',
    "id:u=uuid ambition_id:u! sector:s geography:j target_market:s time_horizon:s goals_json:j constraints_json:j search_concepts:j status:s='current' created_at:t=now updated_at:t=now",
    { links: [{ col: 'ambition_id', type: 'HAS_CONTEXT', target: 'Ambition', key: 'id', prefix: 'amb_', reverse: true }] },
  ),

  table(
    'user_intelligence_profiles',
    'id:u=uuid user_id:u! role:s activity:s ambition:s direction:s timeline:s categories:j geography_focus:s depth:s prefered_language:s report_language:s embedding:v created_at:t=now updated_at:t=now',
    { fks: { user_id: 'users:cascade' }, unique: [['user_id']] },
  ),

  table('daily_pipeline_counter', 'id:u=uuid user_id:u! run_date:d! run_count:n=1 last_run_at:t=now', {
    fks: { user_id: 'users:cascade' },
    unique: [['user_id', 'run_date']],
  }),

  table('fetch_jobs', 'id:u=uuid user_id:u! trigger:s status:s started_at:t completed_at:t error:s created_at:t=now stats:j heartbeat_at:t progress:s', {
    fks: { user_id: 'users:cascade' },
  }),

  table('batch_runs', 'id:u=uuid scheduled_for:t! status:s started_at:t completed_at:t users_processed:n users_total:n created_at:t=now error:s', {
    unique: [['scheduled_for']],
  }),

  table('daily_reports', 'id:u=uuid user_id:u! run_id:s report_date:d! summary:s overall_context:s created_at:t=now generated_at:t=now', {
    fks: { user_id: 'users:cascade' },
    unique: [['user_id', 'report_date']],
    links: [{ col: 'user_id', type: 'RECEIVED', target: 'Founder', key: 'id', prefix: 'founder_', reverse: true }],
  }),

  table(
    'report_items',
    'id:u=uuid report_id:u! development_id:u headline:s! summary:s why_it_matters:s confidence:n evidence_strength:s sources:j relevance_reason:s created_at:t=now story_id:u ambition_id:u continuity:s what_changed:s world_significance:n personal_relevance:n relevance_basis:s could_change:s attention:s assumption_id:u assumption_note:s assumption_reconsider:s assumption_effect:s',
    {
      fks: {
        report_id: 'daily_reports:cascade',
      },
      unique: [['report_id', 'development_id']],
      enums: { attention: ATTENTION, assumption_effect: EFFECTS },
      links: [
        { col: 'report_id', type: 'INCLUDES', target: 'Tbl_daily_reports', key: '_pk', reverse: true },
        { col: 'development_id', type: 'ABOUT', target: 'Development', key: 'id', prefix: 'dev_' },
        { col: 'ambition_id', type: 'FOR_AMBITION', target: 'Ambition', key: 'id', prefix: 'amb_' },
        { col: 'assumption_id', type: 'FLAGS', target: 'Assumption', key: 'id', prefix: 'assm_' },
      ],
    },
  ),

  table(
    'bidi_sessions',
    "id:u=uuid user_id:u! report_id:u language:s started_at:t=now ended_at:t status:s!='active' end_reason:s transcript:j summary:j discussed_story_ids:j!=[]",
    { fks: { user_id: 'users:cascade', report_id: 'daily_reports:cascade' } },
  ),

  table('bidi_feedback', 'id:u=uuid session_id:u! report_item_id:u feedback_type:s! feedback_text:s created_at:t=now', {
    fks: { session_id: 'bidi_sessions:cascade', report_item_id: 'report_items:null' },
  }),

  table('daily_voice_usage', 'user_id:u! usage_date:d! sessions:n!=0 tokens:n!=0', { pk: ['user_id', 'usage_date'], fks: { user_id: 'users:cascade' } }),

  table('briefing_scripts', 'id:u=uuid user_id:u! report_id:u! script:j! generated_at:t!=now', {
    fks: { user_id: 'users:cascade', report_id: 'daily_reports:cascade' },
    unique: [['report_id']],
    links: [{ col: 'report_id', type: 'HAS_SCRIPT', target: 'Tbl_daily_reports', key: '_pk', reverse: true }],
  }),

  table('ambition_period_summaries', 'id:u=uuid user_id:u! ambition_id:u! period:s! period_start:d! summary:s! items_hash:s! generated_at:t!=now', {
    fks: { user_id: 'users:cascade' },
    links: [{ col: 'ambition_id', type: 'HAS_SUMMARY', target: 'Ambition', key: 'id', prefix: 'amb_', reverse: true }],
    unique: [['user_id', 'ambition_id', 'period', 'period_start']],
    enums: { period: ['day', 'week', 'month', 'year'] },
  }),

  // Actions are not a table: each is an Action node (services/actionNodes.ts). Their update log, evidence and reassessments hang off the node by an edge.

  table('commitment_updates', 'id:u=uuid commitment_id:u! user_id:u! kind:s! note:s blocker:s next_step:s review_at:t created_at:t!=now expectation:s', {
    fks: { user_id: 'users:cascade' },
    links: [{ col: 'commitment_id', type: 'HAS_UPDATE', target: 'Action', key: 'id', prefix: 'act_', reverse: true }],
    enums: {
      kind: ['accepted', 'scheduled', 'progress', 'completed', 'blocked', 'rescheduled', 'dismissed', 'superseded', 'reassessed'],
      expectation: ['met', 'partly', 'not_met'],
    },
    appendOnly: true,
  }),

  table('commitment_evidence', 'id:u=uuid commitment_id:u! user_id:u! url:s label:s note:s created_at:t!=now', {
    fks: { user_id: 'users:cascade' },
    links: [{ col: 'commitment_id', type: 'HAS_EVIDENCE', target: 'Action', key: 'id', prefix: 'act_', reverse: true }],
    checks: [(r) => (r.url == null && r.note == null ? 'commitment_evidence_check' : null)],
    appendOnly: true,
  }),

  table('commitment_reassessments', 'id:u=uuid commitment_id:u! user_id:u! development_id:u recommendation:s! reason:s! created_at:t!=now', {
    fks: { user_id: 'users:cascade' },
    links: [{ col: 'commitment_id', type: 'HAS_REASSESSMENT', target: 'Action', key: 'id', prefix: 'act_', reverse: true }],
    unique: [['commitment_id', 'development_id']],
    enums: { recommendation: ['continue', 'change', 'close'] },
  }),

  table(
    'behavioural_observations',
    "id:u=uuid user_id:u! observation_type:s! statement:s! evidence_count:n!=1 confidence:n!=0.5 status:s!='suggested' source_commitment_ids:j!=[] created_at:t!=now updated_at:t!=now",
    {
      fks: { user_id: 'users:cascade' },
      enums: {
        observation_type: ['completion_pattern', 'rescheduling_pattern', 'blocker_pattern', 'preference'],
        status: ['suggested', 'confirmed', 'dismissed'],
      },
      checks: [
        (r) => (num(r.evidence_count) !== null && num(r.evidence_count)! <= 0 ? 'behavioural_observations_evidence_count_check' : null),
        (r) => (num(r.confidence) !== null && (num(r.confidence)! < 0 || num(r.confidence)! > 1) ? 'behavioural_observations_confidence_check' : null),
      ],
    },
  ),

  table(
    'commitment_notifications',
    "id:u=uuid user_id:u! commitment_id:u! kind:s! scheduled_for:t! delivered_at:t read_at:t status:s!='pending' attempt_count:n!=0 last_error:s created_at:t!=now",
    {
      fks: { user_id: 'users:cascade' },
      unique: [['commitment_id', 'kind', 'scheduled_for']],
      enums: { kind: ['review_due', 'review_missed', 'reassessment_ready'], status: ['pending', 'delivered', 'failed', 'cancelled'] },
    },
  ),

  table('commitment_job_runs', 'id:u=uuid job_key:s! job_type:s! status:s! started_at:t!=now completed_at:t details:j!={} error:s', {
    unique: [['job_key']],
    enums: { job_type: ['review_notifications', 'event_reassessment', 'relate_projection'], status: ['started', 'completed', 'failed'] },
  }),
];

/**
 * Operational data: accounts, daily limits and job bookkeeping. Everything else is the core (news, plans, evidence, decisions, briefings,
 * memory, feedback, actions) and always lives in Relate. These live in Postgres (STORAGE=supabase) or, for a zero-install run, in Relate too.
 */
export const OPS_TABLES: ReadonlySet<string> = new Set([
  'users',
  'daily_pipeline_counter',
  'fetch_jobs',
  'batch_runs',
  'daily_voice_usage',
  'commitment_job_runs',
  'commitment_notifications',
]);
/** The database functions that only touch operational tables. */
export const OPS_RPCS: ReadonlySet<string> = new Set(['consume_daily_run', 'consume_voice_session', 'refund_voice_session', 'add_voice_tokens']);

export const TABLES: ReadonlyMap<string, TableDef> = new Map(DEFINITIONS.map((t) => [t.name, t]));

/** Tables whose foreign keys point at `target`, with the column and what happens to them when a row of `target` is deleted. */
export function referencing(target: string): Array<{ table: TableDef; column: string; onDelete: OnDelete }> {
  const out: Array<{ table: TableDef; column: string; onDelete: OnDelete }> = [];
  for (const t of TABLES.values()) for (const [column, fk] of t.fks) if (fk.table === target) out.push({ table: t, column, onDelete: fk.onDelete });
  return out;
}

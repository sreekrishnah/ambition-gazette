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
}

interface Options {
  pk?: string[];
  /** column -> "table:onDelete" */
  fks?: Record<string, string>;
  unique?: Array<string[] | UniqueKey>;
  enums?: Record<string, readonly string[]>;
  checks?: Array<(row: Row) => string | null>;
  appendOnly?: boolean;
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

function table(name: string, columns: string, options: Options = {}): TableDef {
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
  };
}

const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const num = (v: unknown): number | null => (typeof v === 'number' ? v : null);

const COMMITMENT_STATUSES = ['proposed', 'accepted', 'scheduled', 'in_progress', 'completed', 'blocked', 'dismissed', 'superseded', 'expired'] as const;
const ATTENTION = ['act', 'know', 'fyi'] as const;
const EFFECTS = ['challenges', 'supports', 'opportunity'] as const;

const DEFINITIONS: TableDef[] = [
  table('users', 'id:u=uuid email:s! full_name:s password_hash:s created_at:t=now updated_at:t=now email_alerts:b!=true', { unique: [['email']] }),

  table(
    'ambitions',
    'id:u=uuid user_id:u! title:s! description:s horizon:s geography:s status:s=\'active\' scenario_id:s embedding:v created_at:t=now updated_at:t=now priority:n!=2 expires_at:t',
    {
      fks: { user_id: 'users:cascade' },
      enums: { status: ['active', 'paused', 'achieved', 'archived'] },
      checks: [(r) => (num(r.priority) !== null && (num(r.priority)! < 1 || num(r.priority)! > 3) ? 'ambitions_priority_check' : null)],
    },
  ),

  table(
    'ambition_context',
    'id:u=uuid ambition_id:u! sector:s geography:j target_market:s time_horizon:s goals_json:j constraints_json:j search_concepts:j status:s=\'current\' created_at:t=now updated_at:t=now',
    { fks: { ambition_id: 'ambitions:cascade' } },
  ),

  table(
    'user_intelligence_profiles',
    'id:u=uuid user_id:u! role:s activity:s ambition:s direction:s timeline:s categories:j geography_focus:s depth:s prefered_language:s report_language:s embedding:v created_at:t=now updated_at:t=now',
    { fks: { user_id: 'users:cascade' }, unique: [['user_id']] },
  ),

  table(
    'articles',
    'id:u=uuid external_url:s! title:s! snippet:s publisher:s published_at:t source_country:s language:s image_url:s gdelt_query:s scenario_id:s embedding:v fetched_at:t=now created_at:t=now',
    { unique: [['external_url']] },
  ),

  table(
    'stories',
    'id:u=uuid canonical_key:s! title:s! summary:s category:s entities_json:j geography:s first_seen_at:t last_updated_at:t status:s=\'active\' world_significance:n significance_reason:s scenario_id:s embedding:v created_at:t=now updated_at:t=now',
    { unique: [['canonical_key']] },
  ),

  table(
    'developments',
    'id:u=uuid story_id:u! canonical_event_key:s headline:s! summary:s development_type:s state_change_type:s occurred_at:t first_reported_at:t source_count:n independent_source_count:n evidence_strength:s world_significance:n what_changed:s! previous_state:s! new_state:s! evidence_json:j scenario_id:s embedding:v created_at:t=now continuity:s significance_reason:s',
    {
      fks: { story_id: 'stories:cascade' },
      unique: [['story_id', 'canonical_event_key']],
      enums: { continuity: ['new', 'updated', 'confirmed', 'contradicted', 'escalated', 'resolved', 'consequence'] },
    },
  ),

  table('story_sources', 'id:u=uuid story_id:u! development_id:u article_id:u! url:s! title:s publisher:s published_at:t snippet:s', {
    fks: { story_id: 'stories:cascade', development_id: 'developments:null', article_id: 'articles:cascade' },
    unique: [['article_id', 'development_id']],
  }),

  table(
    'tracked_stories',
    'id:u=uuid user_id:u! story_id:u! ambition_id:u last_seen_development_id:u tracked_at:t!=now importance:s status:s=\'active\' created_at:t=now updated_at:t=now',
    {
      fks: { user_id: 'users:cascade', story_id: 'stories:cascade', ambition_id: 'ambitions:cascade', last_seen_development_id: 'developments:restrict' },
      unique: [['user_id', 'story_id']],
    },
  ),

  table(
    'world_coverage',
    'id:u=uuid development_id:u! user_id:u! world_significance:n significance_reason:s override_triggered:b override_type:s must_know:b suppression_allowed:b shown_to_user:b shown_at:t personal_relevance:n relevance_reasons:j evaluated_at:t=now ambition_id:u relevance_basis:s suppressed:b!=false suppressed_reason:s attention:s',
    {
      fks: { development_id: 'developments:cascade', user_id: 'users:cascade', ambition_id: 'ambitions:null' },
      unique: [['user_id', 'development_id']],
      enums: { attention: ATTENTION },
      checks: [(r) => (r.must_know === true && r.suppression_allowed === true ? 'world_coverage_check' : null)],
    },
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

  table('feedback', 'id:u=uuid user_id:u! story_id:u development_id:u feedback_type:s reason:s created_at:t=now report_item_id:u expires_at:t', {
    fks: { user_id: 'users:cascade', story_id: 'stories:null', development_id: 'developments:null', report_item_id: 'report_items:null' },
    enums: {
      feedback_type: ['relevant', 'not_relevant', 'already_know', 'too_much', 'more_like_this', 'less_like_this', 'track', 'untrack', 'source_not_trusted', 'not_interested_temporarily'],
    },
  }),

  table(
    'user_memory',
    'id:u=uuid user_id:u! memory_type:s! content:s! structured_value:j confidence:n source:s valid_from:t valid_until:t created_at:t=now updated_at:t=now embedding:v status:s=\'active\' topic:s strength:n priority:n',
    {
      fks: { user_id: 'users:cascade' },
      enums: {
        memory_type: ['identity', 'interest', 'temporary_interest', 'tracked_entity', 'suppression', 'temporary_suppression'],
        status: ['active', 'archived'],
      },
      unique: [{ cols: ['user_id', 'memory_type', 'topic'], when: (r) => r.status === 'active' && r.topic != null }],
      checks: [(r) => (num(r.strength) !== null && (num(r.strength)! < 0 || num(r.strength)! > 1) ? 'user_memory_strength_check' : null)],
    },
  ),

  table('memory_events', 'id:u=uuid user_id:u! memory_id:u event_type:s! old_value:s new_value:s source:s created_at:t=now', {
    fks: { user_id: 'users:cascade', memory_id: 'user_memory:cascade' },
  }),

  table('daily_reports', 'id:u=uuid user_id:u! run_id:s report_date:d! summary:s overall_context:s created_at:t=now generated_at:t=now', {
    fks: { user_id: 'users:cascade' },
    unique: [['user_id', 'report_date']],
  }),

  table(
    'report_items',
    'id:u=uuid report_id:u! development_id:u headline:s! summary:s why_it_matters:s confidence:n evidence_strength:s sources:j relevance_reason:s created_at:t=now story_id:u ambition_id:u continuity:s what_changed:s world_significance:n personal_relevance:n relevance_basis:s could_change:s attention:s assumption_id:u assumption_note:s assumption_reconsider:s assumption_effect:s',
    {
      fks: {
        report_id: 'daily_reports:cascade',
        development_id: 'developments:null',
        story_id: 'stories:cascade',
        ambition_id: 'ambitions:null',
        assumption_id: 'ambition_assumptions:null',
      },
      unique: [['report_id', 'development_id']],
      enums: { attention: ATTENTION, assumption_effect: EFFECTS },
    },
  ),

  table(
    'bidi_sessions',
    'id:u=uuid user_id:u! report_id:u language:s started_at:t=now ended_at:t status:s!=\'active\' end_reason:s transcript:j summary:j discussed_story_ids:j!=[]',
    { fks: { user_id: 'users:cascade', report_id: 'daily_reports:cascade' } },
  ),

  table('bidi_feedback', 'id:u=uuid session_id:u! report_item_id:u feedback_type:s! feedback_text:s created_at:t=now', {
    fks: { session_id: 'bidi_sessions:cascade', report_item_id: 'report_items:null' },
  }),

  table('daily_voice_usage', 'user_id:u! usage_date:d! sessions:n!=0 tokens:n!=0', { pk: ['user_id', 'usage_date'], fks: { user_id: 'users:cascade' } }),

  table('briefing_scripts', 'id:u=uuid user_id:u! report_id:u! script:j! generated_at:t!=now', {
    fks: { user_id: 'users:cascade', report_id: 'daily_reports:cascade' },
    unique: [['report_id']],
  }),

  table('ambition_period_summaries', 'id:u=uuid user_id:u! ambition_id:u! period:s! period_start:d! summary:s! items_hash:s! generated_at:t!=now', {
    fks: { user_id: 'users:cascade', ambition_id: 'ambitions:cascade' },
    unique: [['user_id', 'ambition_id', 'period', 'period_start']],
    enums: { period: ['day', 'week', 'month', 'year'] },
  }),

  table(
    'ambition_assumptions',
    'id:u=uuid ambition_id:u! user_id:u! statement:s! status:s!=\'holding\' challenged_by_development_id:u challenged_at:t challenge_reason:s created_at:t!=now updated_at:t!=now decided_at:t',
    {
      fks: { ambition_id: 'ambitions:cascade', user_id: 'users:cascade', challenged_by_development_id: 'developments:null' },
      enums: { status: ['holding', 'watch', 'challenged'] },
    },
  ),

  table(
    'assumption_signals',
    'id:u=uuid assumption_id:u! user_id:u! development_id:u! effect:s! reason:s! reconsider:s confidence:n! publisher_count:n!=1 occurred_at:t! created_at:t!=now',
    {
      fks: { assumption_id: 'ambition_assumptions:cascade', user_id: 'users:cascade', development_id: 'developments:cascade' },
      unique: [['assumption_id', 'development_id']],
      enums: { effect: EFFECTS },
    },
  ),

  table('assumption_decisions', 'id:u=uuid assumption_id:u! user_id:u! decision:s! created_at:t!=now', {
    fks: { assumption_id: 'ambition_assumptions:cascade', user_id: 'users:cascade' },
    enums: { decision: ['keep', 'dismiss', 'change_plan'] },
  }),

  table(
    'action_commitments',
    'id:u=uuid user_id:u! ambition_id:u! assumption_id:u development_id:u title:s! expected_outcome:s rationale:s priority:s!=\'medium\' status:s!=\'proposed\' review_at:t accepted_at:t resolved_at:t resolution_reason:s superseded_by:u created_at:t!=now updated_at:t!=now idempotency_key:s action_fingerprint:s due_at:t version:n!=1',
    {
      fks: {
        user_id: 'users:cascade',
        ambition_id: 'ambitions:cascade',
        assumption_id: 'ambition_assumptions:null',
        development_id: 'developments:null',
        superseded_by: 'action_commitments:null',
      },
      enums: { priority: ['low', 'medium', 'high', 'urgent'], status: COMMITMENT_STATUSES },
      checks: [(r) => (str(r.title) !== null && (str(r.title)!.length < 3 || str(r.title)!.length > 240) ? 'action_commitments_title_check' : null)],
      unique: [
        { cols: ['user_id', 'idempotency_key'], when: (r) => r.idempotency_key != null },
        {
          cols: ['user_id', 'development_id', 'action_fingerprint'],
          when: (r) => r.development_id != null && !['completed', 'dismissed', 'superseded', 'expired'].includes(String(r.status)),
        },
      ],
    },
  ),

  table(
    'commitment_updates',
    'id:u=uuid commitment_id:u! user_id:u! kind:s! note:s blocker:s next_step:s review_at:t created_at:t!=now expectation:s',
    {
      fks: { commitment_id: 'action_commitments:cascade', user_id: 'users:cascade' },
      enums: {
        kind: ['accepted', 'scheduled', 'progress', 'completed', 'blocked', 'rescheduled', 'dismissed', 'superseded', 'reassessed'],
        expectation: ['met', 'partly', 'not_met'],
      },
      appendOnly: true,
    },
  ),

  table('commitment_evidence', 'id:u=uuid commitment_id:u! user_id:u! url:s label:s note:s created_at:t!=now', {
    fks: { commitment_id: 'action_commitments:cascade', user_id: 'users:cascade' },
    checks: [(r) => (r.url == null && r.note == null ? 'commitment_evidence_check' : null)],
    appendOnly: true,
  }),

  table('commitment_reassessments', 'id:u=uuid commitment_id:u! user_id:u! development_id:u recommendation:s! reason:s! created_at:t!=now', {
    fks: { commitment_id: 'action_commitments:cascade', user_id: 'users:cascade', development_id: 'developments:null' },
    unique: [['commitment_id', 'development_id']],
    enums: { recommendation: ['continue', 'change', 'close'] },
  }),

  table(
    'behavioural_observations',
    'id:u=uuid user_id:u! observation_type:s! statement:s! evidence_count:n!=1 confidence:n!=0.5 status:s!=\'suggested\' source_commitment_ids:j!=[] created_at:t!=now updated_at:t!=now',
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
    'id:u=uuid user_id:u! commitment_id:u! kind:s! scheduled_for:t! delivered_at:t read_at:t status:s!=\'pending\' attempt_count:n!=0 last_error:s created_at:t!=now',
    {
      fks: { user_id: 'users:cascade', commitment_id: 'action_commitments:cascade' },
      unique: [['commitment_id', 'kind', 'scheduled_for']],
      enums: { kind: ['review_due', 'review_missed', 'reassessment_ready'], status: ['pending', 'delivered', 'failed', 'cancelled'] },
    },
  ),

  table('commitment_job_runs', 'id:u=uuid job_key:s! job_type:s! status:s! started_at:t!=now completed_at:t details:j!={} error:s', {
    unique: [['job_key']],
    enums: { job_type: ['review_notifications', 'event_reassessment', 'relate_projection'], status: ['started', 'completed', 'failed'] },
  }),
];

export const TABLES: ReadonlyMap<string, TableDef> = new Map(DEFINITIONS.map((t) => [t.name, t]));

/** Tables whose foreign keys point at `target`, with the column and what happens to them when a row of `target` is deleted. */
export function referencing(target: string): Array<{ table: TableDef; column: string; onDelete: OnDelete }> {
  const out: Array<{ table: TableDef; column: string; onDelete: OnDelete }> = [];
  for (const t of DEFINITIONS) for (const [column, fk] of t.fks) if (fk.table === target) out.push({ table: t, column, onDelete: fk.onDelete });
  return out;
}

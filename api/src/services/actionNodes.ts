import { errors } from '../lib/errors';
import { getRelate } from '../lib/relate';
import type { ActionRow, Tx } from './graphSync';

/**
 * An action is one Action node: it holds the whole state (status, version, review time, the ids it links to), and the edges
 * HAS_ACTION, ADDRESSES and TRIGGERED_BY tie it to the ambition, assumption and development behind it. Its update log, evidence and
 * reassessments are rows that hang off the node by a HAS_UPDATE / HAS_EVIDENCE / HAS_REASSESSMENT edge. There is no second copy.
 */
export type ActionRecord = ActionRow & { user_id: string; updated_at: string; version: number };

const orNull = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);

const RETURN = `x.id AS id, x.ownerUserId AS userId, x.ambitionId AS ambitionId, x.assumptionId AS assumptionId, x.developmentId AS developmentId, x.title AS title,
  x.expectedOutcome AS expectedOutcome, x.rationale AS rationale, x.priority AS priority, x.status AS status, x.dueAt AS dueAt, x.reviewAt AS reviewAt,
  x.acceptedAt AS acceptedAt, x.resolvedAt AS resolvedAt, x.resolutionReason AS resolutionReason, x.version AS version, x.createdAt AS createdAt,
  x.updatedAt AS updatedAt, x.idempotencyKey AS idempotencyKey, x.fingerprint AS fingerprint`;

function toRecord(r: Record<string, unknown>): ActionRecord {
  return {
    id: String(r.id).replace(/^act_/, ''), user_id: String(r.userId), ambition_id: String(r.ambitionId), assumption_id: orNull(r.assumptionId), development_id: orNull(r.developmentId),
    title: String(r.title), expected_outcome: orNull(r.expectedOutcome), rationale: orNull(r.rationale), priority: String(r.priority), status: String(r.status),
    due_at: orNull(r.dueAt), review_at: orNull(r.reviewAt), accepted_at: orNull(r.acceptedAt), resolved_at: orNull(r.resolvedAt), resolution_reason: orNull(r.resolutionReason),
    version: Number(r.version), created_at: String(r.createdAt), updated_at: String(r.updatedAt), idempotency_key: orNull(r.idempotencyKey), action_fingerprint: orNull(r.fingerprint),
  };
}

export interface ActionFilter { userId?: string; ids?: string[]; statuses?: string[]; withDevelopment?: boolean; createdSince?: string }

/** Actions matching the filter; the same filters the old table queries used. Order: review time (soonest first, none last), then newest. */
export function actionRecords(filter: ActionFilter = {}): ActionRecord[] {
  const rows = getRelate().query<Record<string, unknown>>(
    `MATCH (x:Action)
     WHERE ($uid = '' OR x.ownerUserId = $uid)
       AND (size($ids) = 0 OR x.id IN $ids)
       AND (size($statuses) = 0 OR x.status IN $statuses)
       AND ($dev = false OR x.developmentId <> '')
       AND x.createdAt >= $since
     RETURN ${RETURN}`,
    { uid: filter.userId ?? '', ids: (filter.ids ?? []).map((id) => `act_${id}`), statuses: filter.statuses ?? [], dev: filter.withDevelopment ?? false, since: filter.createdSince ?? '' },
  );
  return rows.map(toRecord).sort((a, b) => {
    if (a.review_at !== b.review_at) return a.review_at === null ? 1 : b.review_at === null ? -1 : a.review_at.localeCompare(b.review_at);
    return b.created_at.localeCompare(a.created_at);
  });
}

/** The user's action by id, or a not-found error (also for someone else's action). */
export function ownedAction(userId: string, id: string): ActionRecord {
  const row = actionRecords({ userId, ids: [id] })[0];
  if (!row) throw errors.notFound('Commitment');
  return row;
}

/** Writes the action node and its edges. Edges are MATCHes: a missing assumption or development only means a missing edge. */
export function writeAction(tx: Tx, x: ActionRow, ownerUserId: string): void {
  const id = `act_${x.id}`;
  tx.query(
    `MERGE (x:Action {id: $id})
     SET x.title = $title, x.status = $status, x.priority = $priority, x.dueAt = $due, x.reviewAt = $review, x.createdAt = $created,
         x.updatedAt = $updated, x.resolvedAt = $resolved, x.version = $version, x.expectedOutcome = $outcome, x.rationale = $rationale,
         x.idempotencyKey = $idem, x.fingerprint = $fp, x.ownerUserId = $owner, x.ambitionId = $aid, x.assumptionId = $sid, x.developmentId = $did,
         x.acceptedAt = $accepted, x.resolutionReason = $reason`,
    {
      id, title: x.title, status: x.status, priority: x.priority, due: x.due_at ?? '', review: x.review_at ?? '', created: x.created_at,
      updated: x.updated_at ?? x.created_at, resolved: x.resolved_at ?? '', version: x.version ?? 1, outcome: x.expected_outcome ?? '', rationale: x.rationale ?? '',
      idem: x.idempotency_key ?? '', fp: x.action_fingerprint ?? '', owner: ownerUserId, aid: x.ambition_id, sid: x.assumption_id ?? '', did: x.development_id ?? '',
      accepted: x.accepted_at ?? '', reason: x.resolution_reason ?? '',
    },
  );
  tx.query(`MATCH (a:Ambition {id: $aid}), (x:Action {id: $id}) MERGE (a)-[:HAS_ACTION]->(x)`, { aid: `amb_${x.ambition_id}`, id });
  if (x.assumption_id) tx.query(`MATCH (x:Action {id: $id}), (s:Assumption {id: $sid}) MERGE (x)-[:ADDRESSES]->(s)`, { id, sid: `assm_${x.assumption_id}` });
  if (x.development_id) tx.query(`MATCH (x:Action {id: $id}), (d:Development {id: $did}) MERGE (x)-[:TRIGGERED_BY]->(d)`, { id, did: `dev_${x.development_id}` });
}

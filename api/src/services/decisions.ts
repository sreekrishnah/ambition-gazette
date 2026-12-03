import { getRelate, RelateService } from '../lib/relate';
import { liveFounderId } from './graphSync';

/**
 * What the system decided about each development for one person, kept in Relate as an edge:
 *
 *   (Founder)-[:SAW {show, attention, personalRelevance, basis, ...}]->(Development)
 *
 * The edge is the decision record: why a development was shown or set aside, how strongly it matters to this person, and the model's cached
 * judgement behind it. Selection and ranking for the briefing read these edges, so what the person sees can always be traced to the graph.
 */

export interface Decision {
  developmentId: string;
  shown: boolean;
  suppressed: boolean;
  suppressedReason: string | null;
  attention: string | null;
  basis: string | null;
  personalRelevance: number;
  ambitionId: string | null;
  worldSignificance: number | null;
  significanceReason: string | null;
  /** Factors, the cached model assessment and any world-event verdict; opaque to the store. */
  reasons: Record<string, unknown>;
  evaluatedAt: string;
}

export type DecisionPatch = Partial<Omit<Decision, 'developmentId' | 'evaluatedAt'>>;

const DEV = 'dev_';
const strip = (id: string): string => (id.startsWith(DEV) ? id.slice(DEV.length) : id);

function parse(p: Record<string, unknown>, developmentId: string): Decision {
  let reasons: Record<string, unknown> = {};
  if (typeof p.reasons === 'string' && p.reasons) {
    try {
      reasons = JSON.parse(p.reasons) as Record<string, unknown>;
    } catch {
      reasons = {};
    }
  }
  return {
    developmentId,
    shown: p.shown === true,
    suppressed: p.suppressed === true,
    suppressedReason: (p.suppressedReason as string) || null,
    attention: (p.attention as string) || null,
    basis: (p.basis as string) || null,
    personalRelevance: Number(p.personalRelevance ?? 0),
    ambitionId: (p.ambitionId as string) || null,
    worldSignificance: typeof p.worldSignificance === 'number' && p.worldSignificance >= 0 ? p.worldSignificance : null,
    significanceReason: (p.significanceReason as string) || null,
    reasons,
    evaluatedAt: String(p.evaluatedAt ?? ''),
  };
}

export function createDecisions(relate: () => RelateService = getRelate) {
  const read = <T>(cypher: string, params: Record<string, unknown>): T[] => relate().query<T>(cypher, params as never);

  return {
    /** The decisions made for this person about these developments (all of them when no ids are given). */
    get(userId: string, developmentIds?: string[]): Map<string, Decision> {
      const filter = developmentIds ? 'WHERE d.id IN $ids' : '';
      const rows = read<{ id: string; p: Record<string, unknown> }>(
        `MATCH (:Founder {id: $fid})-[s:SAW]->(d:Development) ${filter} RETURN d.id AS id, properties(s) AS p`,
        { fid: liveFounderId(userId), ids: (developmentIds ?? []).map((i) => `${DEV}${i}`) },
      );
      return new Map(rows.map((r) => [strip(r.id), parse(r.p, strip(r.id))]));
    },

    /** Records or updates a decision. Fields not in the patch keep their value, so a later step can add a verdict without losing the first. */
    save(userId: string, developmentId: string, patch: DecisionPatch): Decision {
      const current = this.get(userId, [developmentId]).get(developmentId);
      const next: Decision = {
        developmentId,
        shown: false,
        suppressed: false,
        suppressedReason: null,
        attention: null,
        basis: null,
        personalRelevance: 0,
        ambitionId: null,
        worldSignificance: null,
        significanceReason: null,
        reasons: {},
        ...current,
        ...patch,
        evaluatedAt: new Date().toISOString(),
      };
      const fid = liveFounderId(userId);
      const done = relate().transaction((tx) => {
        if (tx.query('MATCH (d:Development {id: $did}) RETURN count(d) AS n', { did: `${DEV}${developmentId}` }).rows[0]?.n === 0) return false;
        tx.query(`MERGE (f:Founder {id: $fid}) ON CREATE SET f.ownerUserId = $uid, f.name = 'You'`, { fid, uid: userId });
        tx.query(
          `MATCH (f:Founder {id: $fid}), (d:Development {id: $did})
           MERGE (f)-[s:SAW]->(d)
           SET s.shown = $shown, s.suppressed = $suppressed, s.suppressedReason = $suppressedReason, s.attention = $attention, s.basis = $basis,
               s.personalRelevance = $personalRelevance, s.ambitionId = $ambitionId, s.worldSignificance = $worldSignificance,
               s.significanceReason = $significanceReason, s.reasons = $reasons, s.evaluatedAt = $evaluatedAt`,
          {
            fid,
            did: `${DEV}${developmentId}`,
            shown: next.shown,
            suppressed: next.suppressed,
            suppressedReason: next.suppressedReason ?? '',
            attention: next.attention ?? '',
            basis: next.basis ?? '',
            personalRelevance: next.personalRelevance,
            ambitionId: next.ambitionId ?? '',
            worldSignificance: next.worldSignificance ?? -1,
            significanceReason: next.significanceReason ?? '',
            reasons: JSON.stringify(next.reasons),
            evaluatedAt: next.evaluatedAt,
          },
        );
        return true;
      });
      if (!done) throw new Error(`Cannot record a decision: development ${developmentId} is not in the graph`);
      return next;
    },

    /**
     * The developments to show, chosen by the graph: shown ones only, the latest per story, urgent first, then the person's own goals before
     * general world events, then by how much each matters to them.
     */
    briefing(userId: string, developmentIds: string[]): string[] {
      if (developmentIds.length === 0) return [];
      const rows = read<{ id: string; story: string }>(
        `MATCH (:Founder {id: $fid})-[s:SAW]->(d:Development)-[:PART_OF]->(st:Story)
         WHERE s.shown = true AND d.id IN $ids
         WITH st.id AS story, max(d.occurredAt) AS latest
         MATCH (:Founder {id: $fid})-[s:SAW]->(d:Development)-[:PART_OF]->(:Story {id: story})
         WHERE s.shown = true AND d.id IN $ids AND d.occurredAt = latest
         RETURN d.id AS id, story
         ORDER BY CASE s.attention WHEN 'act' THEN 0 WHEN 'know' THEN 1 ELSE 2 END, CASE s.basis WHEN 'general' THEN 1 ELSE 0 END, s.personalRelevance DESC`,
        { fid: liveFounderId(userId), ids: developmentIds.map((i) => `${DEV}${i}`) },
      );
      const seen = new Set<string>();
      return rows.filter((r) => !seen.has(r.story) && seen.add(r.story)).map((r) => strip(r.id));
    },

    /** When this person's earliest decision was made; the start of what the system has weighed for them. */
    firstEvaluatedAt(userId: string): string | null {
      const rows = read<{ at: string }>('MATCH (:Founder {id: $fid})-[s:SAW]->(:Development) RETURN min(s.evaluatedAt) AS at', { fid: liveFounderId(userId) });
      return rows[0]?.at || null;
    },
  };
}

export type Decisions = ReturnType<typeof createDecisions>;
export const decisions: Decisions = createDecisions();

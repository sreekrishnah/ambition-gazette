import type { RelateService } from '../lib/relate';

/**
 * Questions only the graph answers cleanly, because actions are nodes linked to the evidence behind them:
 *
 *   Action -ADDRESSES-> Assumption <-TESTS {effect, confidence}- Development -CITED_BY-> Source
 *   Action -TRIGGERED_BY-> Development
 *
 *   actionProvenance:    "which evidence led to this action?"   (a four-hop traversal, grouped per action)
 *   unaddressedPressure: "which challenged assumptions have no open action?"   (an anti-join on ADDRESSES)
 *   actionsByAssumption: what is being done about each assumption, from the graph, which also drives the ambition stage
 */

export const TERMINAL = ['completed', 'dismissed', 'superseded', 'expired'];
export const isOpenStatus = (status: string) => !TERMINAL.includes(status);

export interface ProvenanceEvidence {
  developmentId: string;
  headline: string;
  effect: string;
  confidence: number;
  publishedAt: string;
  /** This is the article that prompted the action. */
  triggering: boolean;
  outlets: Array<{ publisher: string; url: string }>;
}
export interface ActionProvenance {
  actionId: string;
  title: string;
  status: string;
  priority: string;
  dueAt: string;
  reviewAt: string;
  ambitionId: string;
  ambition: string;
  assumptionId: string | null;
  assumption: string | null;
  evidence: ProvenanceEvidence[];
}

interface Row {
  actionId: string; title: string; status: string; priority: string; dueAt: string | null; reviewAt: string | null; ambitionId: string; ambition: string;
  assumptionId: string | null; assumption: string | null;
  did: string | null; headline: string | null; at: string | null; effect: string | null; conf: number | null; publisher: string | null; url: string | null; triggerId: string | null;
}

/** Pure: collapses the action x evidence x source rows of the traversal into one record per action. */
export function groupProvenance(rows: Row[]): ActionProvenance[] {
  const byAction = new Map<string, ActionProvenance>();
  for (const r of rows) {
    let a = byAction.get(r.actionId);
    if (!a) {
      a = { actionId: r.actionId, title: r.title, status: r.status, priority: r.priority, dueAt: r.dueAt ?? '', reviewAt: r.reviewAt ?? '', ambitionId: r.ambitionId, ambition: r.ambition, assumptionId: r.assumptionId, assumption: r.assumption, evidence: [] };
      byAction.set(r.actionId, a);
    }
    if (!r.did) continue;
    let e = a.evidence.find((x) => x.developmentId === r.did);
    if (!e) {
      e = { developmentId: r.did, headline: r.headline ?? '', effect: r.effect ?? '', confidence: Number(r.conf ?? 0), publishedAt: r.at ?? '', triggering: r.did === r.triggerId, outlets: [] };
      a.evidence.push(e);
    }
    if (r.publisher && r.url && !e.outlets.some((o) => o.url === r.url)) e.outlets.push({ publisher: r.publisher, url: r.url });
  }
  for (const a of byAction.values()) {
    a.evidence.sort((x, y) => Number(y.triggering) - Number(x.triggering) || Number(y.effect === 'challenges') - Number(x.effect === 'challenges') || y.confidence - x.confidence);
  }
  return [...byAction.values()];
}

export function actionProvenance(relate: RelateService, founderId: string): ActionProvenance[] {
  return groupProvenance(
    relate.query<Row>(
      `MATCH (:Founder {id: $fid})-[:PURSUES]->(am:Ambition)-[:HAS_ACTION]->(x:Action)
       OPTIONAL MATCH (x)-[:ADDRESSES]->(s:Assumption)
       OPTIONAL MATCH (s)<-[t:TESTS]-(d:Development)
       OPTIONAL MATCH (d)-[:CITED_BY]->(src:Source)
       OPTIONAL MATCH (x)-[:TRIGGERED_BY]->(td:Development)
       RETURN x.id AS actionId, x.title AS title, x.status AS status, x.priority AS priority, x.dueAt AS dueAt, x.reviewAt AS reviewAt,
              am.id AS ambitionId, am.title AS ambition, s.id AS assumptionId, s.statement AS assumption,
              d.id AS did, d.headline AS headline, d.publishedAt AS at, t.effect AS effect, t.confidence AS conf,
              src.publisher AS publisher, src.url AS url, td.id AS triggerId
       ORDER BY x.createdAt DESC`,
      { fid: founderId }
    )
  );
}

export interface PressureGap { assumptionId: string; statement: string; ambitionId: string; challenges: number }

/** Challenged assumptions that no accepted action addresses (a merely proposed one does not count). An anti-join: the action side is optional and must be absent. */
export function unaddressedPressure(relate: RelateService, founderId: string): PressureGap[] {
  const rows = relate.query<PressureGap & { x: string | null }>(
    `MATCH (:Founder {id: $fid})-[:PURSUES]->(am:Ambition)-[:DEPENDS_ON]->(s:Assumption)<-[t:TESTS]-(:Development)
     WHERE t.effect = 'challenges'
     OPTIONAL MATCH (x:Action)-[:ADDRESSES]->(s) WHERE x.status IN ['accepted', 'scheduled', 'in_progress', 'blocked']
     RETURN s.id AS assumptionId, s.statement AS statement, am.id AS ambitionId, count(t) AS challenges, x.id AS x`,
    { fid: founderId }
  );
  const gaps = new Map<string, PressureGap>();
  for (const r of rows) if (!r.x) gaps.set(r.assumptionId, { assumptionId: r.assumptionId, statement: r.statement, ambitionId: r.ambitionId, challenges: Number(r.challenges) });
  return [...gaps.values()];
}

export interface GraphAction { id: string; title: string; status: string; priority: string; dueAt: string; reviewAt: string; createdAt: string }

/** Every action by the assumption it addresses (graph ids, `assm_` prefix kept). */
export function actionsByAssumption(relate: Pick<RelateService, 'query'>, founderId: string): Map<string, GraphAction[]> {
  const rows = relate.query<GraphAction & { assumptionId: string }>(
    `MATCH (:Founder {id: $fid})-[:PURSUES]->(:Ambition)-[:HAS_ACTION]->(x:Action)-[:ADDRESSES]->(s:Assumption)
     RETURN s.id AS assumptionId, x.id AS id, x.title AS title, x.status AS status, x.priority AS priority, x.dueAt AS dueAt, x.reviewAt AS reviewAt, x.createdAt AS createdAt
     ORDER BY x.reviewAt`,
    { fid: founderId }
  );
  const out = new Map<string, GraphAction[]>();
  for (const { assumptionId, ...a } of rows) out.set(assumptionId, [...(out.get(assumptionId) ?? []), a]);
  return out;
}

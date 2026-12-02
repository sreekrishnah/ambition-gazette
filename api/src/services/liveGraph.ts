import { getRelate, RelateService } from '../lib/relate';
import type { GraphTimelineStage, RealityGraphLink, RealityGraphNode, RealityGraphPayload } from './realityGraph';
import { resolveFounderByUserId } from './realityGraph';
import { ensureUserSynced } from './graphSync';
import { createLogger } from '../lib/logger';

/**
 * Explorer payloads for a real user's plan, built only from what graphSync stored in Relate:
 * Founder -> Ambition -> Assumption, and Development -TESTS-> Assumption with its Story and Sources.
 * Nothing is inferred here; every link returned is a stored relationship.
 */

interface PlanRow {
  aid: string; atitle: string; adesc: string | null; ahorizon: string; sid: string; sstatement: string; sstatus: string;
  did: string | null; dhead: string | null; dsummary: string | null; dat: string | null; dtier: string | null;
  effect: string | null; conf: number | null; pc: number | null; reason: string | null;
}

const MY_REALITY_DEVELOPMENTS = 10;
const short = (s: string, n = 38) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export function isLiveFounder(userId: string, relate: RelateService = getRelate()): boolean {
  const f = resolveFounderByUserId(userId, relate);
  return Boolean(f);
}

export interface LiveDevelopmentOption { id: string; label: string; effect: string; publishedAt: string }

/** The user's own developments that tested one of their assumptions, newest first. */
export function listLiveDevelopments(userId: string, relate: RelateService = getRelate(), limit = 8): LiveDevelopmentOption[] {
  const founder = resolveFounderByUserId(userId, relate);
  if (!founder) return [];
  return relate.query<LiveDevelopmentOption>(
    `MATCH (:Founder {id: $fid})-[:PURSUES]->(:Ambition)-[:DEPENDS_ON]->(:Assumption)<-[t:TESTS]-(d:Development)
     RETURN d.id AS id, d.headline AS label, collect(DISTINCT t.effect)[0] AS effect, d.publishedAt AS publishedAt
     ORDER BY publishedAt DESC LIMIT ${Math.trunc(limit)}`,
    { fid: founder.id }
  );
}

export function getLivePlanGraph(userId: string, developmentId?: string, relate: RelateService = getRelate()): RealityGraphPayload {
  const founder = resolveFounderByUserId(userId, relate);
  if (!founder) throw new Error('Founder profile for authenticated user was not found.');
  const mode = developmentId ? 'event_impact' : 'my_reality';

  const rows = relate.query<PlanRow>(
    `MATCH (:Founder {id: $fid})-[:PURSUES]->(a:Ambition)-[:DEPENDS_ON]->(s:Assumption)
     OPTIONAL MATCH (d:Development)-[t:TESTS]->(s)
     RETURN a.id AS aid, a.title AS atitle, a.description AS adesc, a.horizon AS ahorizon, s.id AS sid, s.statement AS sstatement, s.status AS sstatus,
            d.id AS did, d.headline AS dhead, d.summary AS dsummary, d.publishedAt AS dat, d.evidenceTier AS dtier,
            t.effect AS effect, t.confidence AS conf, t.publisherCount AS pc, t.reason AS reason`,
    { fid: founder.id }
  );

  const nodes = new Map<string, RealityGraphNode>();
  const links = new Map<string, RealityGraphLink>();
  const node = (n: RealityGraphNode) => { if (!nodes.has(n.id)) nodes.set(n.id, n); };
  const link = (source: string, target: string, relationship: RealityGraphLink['relationship'], extra: Partial<RealityGraphLink> = {}) => {
    const id = `${source}|${relationship}|${target}`;
    if (!links.has(id)) links.set(id, { id, source, target, relationship, ...extra });
  };

  node({ id: founder.id, type: 'founder', label: founder.name });

  // my_reality keeps the ten most recent developments; event_impact keeps only the selected one.
  const recent = new Set(
    [...new Map(rows.filter((r) => r.did).map((r) => [r.did as string, r.dat ?? ''])).entries()]
      .sort((a, b) => b[1].localeCompare(a[1])).slice(0, MY_REALITY_DEVELOPMENTS).map(([id]) => id)
  );
  const wanted = (did: string | null) => (developmentId ? did === developmentId : Boolean(did && recent.has(did)));
  const testedAssumptions = new Set(rows.filter((r) => developmentId && r.did === developmentId).map((r) => r.sid));

  for (const r of rows) {
    if (developmentId && !testedAssumptions.has(r.sid)) continue;
    node({
      id: r.aid,
      type: 'ambition',
      label: r.atitle,
      shortLabel: short(r.atitle),
      sublabel: r.ahorizon ? `Horizon: ${r.ahorizon}` : undefined,
      description: r.adesc || undefined,
    });
    node({ id: r.sid, type: 'assumption', label: r.sstatement, shortLabel: short(r.sstatement), status: r.sstatus });
    link(founder.id, r.aid, 'PURSUES');
    link(r.aid, r.sid, 'DEPENDS_ON');
    if (wanted(r.did)) {
      node({
        id: r.did as string,
        type: 'development',
        label: r.dhead ?? '',
        shortLabel: short(r.dhead ?? ''),
        sublabel: r.dat ? r.dat.slice(0, 10) : undefined,
        description: r.dsummary || r.reason || undefined,
        evidenceTier: r.dtier ?? undefined,
      });
      link(r.did as string, r.sid, 'TESTS', { effect: r.effect ?? undefined, confidence: r.conf ?? undefined, mechanism: r.reason ?? undefined, evidenceTier: r.dtier ?? undefined, isDirect: true });
    }
  }

  if (developmentId && !nodes.has(developmentId)) throw new Error(`Development "${developmentId}" has not tested any of your assumptions.`);

  // Story, sources, and stored MarketFactor links attached to the shown plan & developments.
  const shownDevs = [...nodes.values()].filter((n) => n.type === 'development').map((n) => n.id);
  const shownAssms = [...nodes.values()].filter((n) => n.type === 'assumption').map((n) => n.id);

  if (shownAssms.length > 0) {
    for (const mf of relate.query<{ sid: string; mid: string; name: string; cat: string; how: string | null }>(
      `MATCH (s:Assumption)-[c:COVERS]->(m:MarketFactor)
       WHERE s.id IN $sids
       RETURN s.id AS sid, m.id AS mid, m.name AS name, m.category AS cat, c.source AS how`,
      { sids: shownAssms }
    )) {
      node({ id: mf.mid, type: 'market_factor', label: mf.name, shortLabel: short(mf.name), sublabel: mf.cat || undefined, metadata: { category: mf.cat } });
      link(mf.sid, mf.mid, 'COVERS', { matchedBy: mf.how === 'embedding' ? 'similarity' : mf.how ? 'model' : undefined });
    }
  }

  for (const did of shownDevs) {
    for (const s of relate.query<{ id: string; title: string; category: string }>(
      'MATCH (:Development {id: $did})-[:PART_OF]->(st:Story) RETURN st.id AS id, st.title AS title, st.category AS category', { did })) {
      node({ id: s.id, type: 'story', label: s.title, shortLabel: short(s.title), sublabel: s.category || undefined });
      link(did, s.id, 'PART_OF');
    }
    for (const mf of relate.query<{ mid: string; name: string; cat: string; mech: string | null; conf: number | null; tier: string | null; effect: string | null }>(
      `MATCH (:Development {id: $did})-[a:AFFECTS]->(m:MarketFactor)
       RETURN m.id AS mid, m.name AS name, m.category AS cat, a.mechanism AS mech, a.confidence AS conf, a.evidenceTier AS tier, a.effect AS effect`,
      { did }
    )) {
      node({ id: mf.mid, type: 'market_factor', label: mf.name, shortLabel: short(mf.name), sublabel: mf.cat || undefined, metadata: { category: mf.cat } });
      link(did, mf.mid, 'AFFECTS', { mechanism: mf.mech ?? undefined, confidence: mf.conf ?? undefined, evidenceTier: mf.tier ?? undefined, effect: mf.effect ?? undefined, isDirect: true });
    }
    if (developmentId) {
      for (const s of relate.query<{ id: string; publisher: string; url: string; at: string }>(
        'MATCH (:Development {id: $did})-[:CITED_BY]->(s:Source) RETURN s.id AS id, s.publisher AS publisher, s.url AS url, s.publishedAt AS at', { did })) {
        node({ id: s.id, type: 'source', label: s.publisher, shortLabel: short(s.publisher), sublabel: s.at || undefined, metadata: { url: s.url, publisher: s.publisher } });
        link(did, s.id, 'CITED_BY');
      }
    }
  }

  const shownMfs = [...nodes.values()].filter((n) => n.type === 'market_factor').map((n) => n.id);
  if (shownMfs.length > 1) {
    for (const p of relate.query<{ src: string; tgt: string; mech: string | null; weight: number | null; tier: string | null }>(
      `MATCH (s:MarketFactor)-[p:PROPAGATES_TO]->(t:MarketFactor)
       WHERE s.id IN $mids AND t.id IN $mids AND s.id <> t.id
       RETURN s.id AS src, t.id AS tgt, p.mechanism AS mech, p.weight AS weight, p.evidenceTier AS tier`,
      { mids: shownMfs }
    )) {
      link(p.src, p.tgt, 'PROPAGATES_TO', { mechanism: p.mech ?? undefined, transmissionWeight: p.weight ?? undefined, evidenceTier: p.tier ?? undefined, isPropagated: true });
    }
  }

  const all = [...nodes.values()];
  const ids = (types: string[]) => all.filter((n) => types.includes(n.type)).map((n) => n.id);
  const plan = ids(['founder', 'ambition', 'assumption']);
  const factors = ids(['market_factor']);
  const evidence = ids(['development', 'story', 'source']);
  const linkIds = (rels: string[]) => [...links.values()].filter((l) => rels.includes(l.relationship)).map((l) => l.id);
  const stage = (id: GraphTimelineStage['id'], label: string, sublabel: string, description: string, nodeIds: string[], rels: string[]): GraphTimelineStage =>
    ({ id, label, sublabel, description, nodeIds, linkIds: linkIds(rels) });
  const withEvidence = [...plan, ...evidence];
  const withFactors = [...withEvidence, ...factors];
  const timeline: GraphTimelineStage[] = [
    stage('before', 'Your plan', 'Before this development', 'Your ambition and the assumptions it depends on.', plan, ['PURSUES', 'DEPENDS_ON']),
    stage('development', 'Development', 'What was reported', 'The development, its story and the sources that reported it.', withEvidence, ['PURSUES', 'DEPENDS_ON', 'PART_OF', 'CITED_BY']),
    stage('direct_impact', 'Direct impact', factors.length ? 'Affects market factors' : 'Judged against your assumption', factors.length ? 'Direct causal links reaching market factors and tested assumptions.' : 'The stored judgement: whether it challenges, supports or opens an opportunity, with its confidence.', withFactors, ['PURSUES', 'DEPENDS_ON', 'PART_OF', 'CITED_BY', 'AFFECTS', 'TESTS']),
    stage('propagation', 'Propagation', factors.length ? 'Market factor coupling' : 'Direct link', factors.length ? 'Factor relationships and covered assumptions linking market shifts to your plan.' : 'The model judged this evidence directly against your assumption. Indirect exposure through market factors is a separate, embedding-based signal (GET /api/graph/exposure).', withFactors, ['PURSUES', 'DEPENDS_ON', 'PART_OF', 'CITED_BY', 'AFFECTS', 'PROPAGATES_TO', 'COVERS', 'TESTS']),
    stage('after', 'Your plan now', 'After this development', 'The assumption status and exposed ambitions as currently stored.', all.map((n) => n.id), ['PURSUES', 'DEPENDS_ON', 'PART_OF', 'CITED_BY', 'AFFECTS', 'PROPAGATES_TO', 'COVERS', 'TESTS']),
  ];

  return {
    nodes: all, links: [...links.values()], timestamp: new Date().toISOString(), founderId: founder.id, founderName: founder.name,
    mode, selectedDevelopmentId: developmentId, timeline,
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const log = createLogger('liveGraph');

/**
 * True when the caller is a real user whose plan is in the graph. Syncs from Supabase first; if that fails it serves
 * the last stored graph.
 */
export async function prepareLiveUser(userId: string): Promise<boolean> {
  if (!UUID.test(userId)) return false;
  try {
    await ensureUserSynced(userId);
  } catch (err) {
    log.warn('graph sync failed, serving the last stored graph', { err: (err as Error).message });
  }
  return isLiveFounder(userId);
}

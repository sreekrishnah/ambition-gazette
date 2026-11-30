import { errors } from '../lib/errors';
import { getRelate, RelateService } from '../lib/relate';
import { findRelatedEvidence } from './graphRetrieval';
import { getDevelopmentById, resolveFounderByUserId } from './realityGraph';

/**
 * The voice agent's Reality Graph tools for real users. Real developments, ambitions and assumptions are stored in
 * Relate as dev_<uuid>, amb_<uuid>, assm_<uuid>, and the evidence between them is a TESTS edge. Every answer here is
 * read from those stored edges; nothing is inferred, and every query is pinned to the caller's own founder node.
 */

const withPrefix = (prefix: string) => (id: string) => (id.startsWith(`${prefix}_`) ? id : `${prefix}_${id}`);
const devId = withPrefix('dev');
const ambId = withPrefix('amb');
const assmId = withPrefix('assm');

function founderOf(userId: string, relate: RelateService) {
  const founder = resolveFounderByUserId(userId, relate);
  if (!founder) throw errors.notFound('Founder profile for authenticated user');
  return founder;
}

function developmentOf(developmentId: string, relate: RelateService) {
  const dev = getDevelopmentById(devId(developmentId), relate);
  if (!dev) throw errors.notFound(`Development "${developmentId}" in the Reality Graph`);
  return dev;
}

export function liveAmbitionImpacts(userId: string, developmentId: string, relate: RelateService = getRelate()) {
  const founder = founderOf(userId, relate);
  const dev = developmentOf(developmentId, relate);
  const impacts = relate.query<Record<string, unknown>>(
    `MATCH (:Founder {id: $fid})-[:PURSUES]->(a:Ambition)-[:DEPENDS_ON]->(s:Assumption)<-[t:TESTS]-(:Development {id: $did})
     RETURN a.id AS ambitionId, a.title AS ambition, s.id AS assumptionId, s.statement AS assumption, s.status AS assumptionStatus,
            t.effect AS effect, t.confidence AS confidence, t.publisherCount AS publisherCount, t.reason AS reason`,
    { fid: founder.id, did: dev.id }
  );
  return {
    ok: true,
    live: true,
    development: { id: dev.id, headline: dev.headline, publishedAt: dev.publishedAt, evidenceTier: dev.evidenceTier },
    totalImpacts: impacts.length,
    impacts,
    summaryNote: impacts.length === 0
      ? 'This development has not tested any of your stated assumptions. Say so plainly; do not guess an impact.'
      : `This development tested ${impacts.length} of your assumptions. The effect, confidence and reason are the stored judgement.`,
  };
}

export function liveDevelopmentEvidence(developmentId: string, relate: RelateService = getRelate()) {
  const dev = developmentOf(developmentId, relate);
  const story = relate.query<{ title: string; category: string }>(
    'MATCH (:Development {id: $did})-[:PART_OF]->(st:Story) RETURN st.title AS title, st.category AS category LIMIT 1', { did: dev.id })[0] ?? null;
  const sources = relate.query<{ publisher: string; url: string; publishedAt: string }>(
    'MATCH (:Development {id: $did})-[:CITED_BY]->(s:Source) RETURN s.publisher AS publisher, s.url AS url, s.publishedAt AS publishedAt LIMIT 5', { did: dev.id });
  return {
    ok: true,
    live: true,
    development: { id: dev.id, headline: dev.headline, publishedAt: dev.publishedAt, evidenceTier: dev.evidenceTier },
    story,
    sources,
    evidenceSummary: sources.length ? `Reported by ${sources.length} stored source${sources.length === 1 ? '' : 's'}.` : 'No stored sources for this development.',
  };
}

export function liveAssumptionContext(userId: string, assumptionId: string, relate: RelateService = getRelate()) {
  const founder = founderOf(userId, relate);
  const head = relate.query<{ statement: string; status: string; ambition: string }>(
    `MATCH (:Founder {id: $fid})-[:PURSUES]->(a:Ambition)-[:DEPENDS_ON]->(s:Assumption {id: $sid})
     RETURN s.statement AS statement, s.status AS status, a.title AS ambition`, { fid: founder.id, sid: assmId(assumptionId) })[0];
  if (!head) throw errors.notFound(`Assumption "${assumptionId}" owned by your founder profile`);
  const evidence = relate.query<Record<string, unknown>>(
    `MATCH (d:Development)-[t:TESTS]->(:Assumption {id: $sid})
     RETURN d.id AS developmentId, d.headline AS headline, t.effect AS effect, t.confidence AS confidence, t.occurredAt AS occurredAt
     ORDER BY occurredAt DESC LIMIT 8`, { sid: assmId(assumptionId) });
  return { ok: true, live: true, assumption: head, evidence, evidenceCount: evidence.length };
}

export function liveExplainPath(userId: string, developmentId: string, ambitionId: string, relate: RelateService = getRelate()) {
  const founder = founderOf(userId, relate);
  const dev = developmentOf(developmentId, relate);
  const rows = relate.query<{ ambition: string; assumption: string; effect: string; confidence: number; reason: string; story: string | null }>(
    `MATCH (:Founder {id: $fid})-[:PURSUES]->(a:Ambition {id: $aid})-[:DEPENDS_ON]->(s:Assumption)<-[t:TESTS]-(:Development {id: $did})
     OPTIONAL MATCH (:Development {id: $did})-[:PART_OF]->(st:Story)
     RETURN a.title AS ambition, s.statement AS assumption, t.effect AS effect, t.confidence AS confidence, t.reason AS reason, st.title AS story`,
    { fid: founder.id, aid: ambId(ambitionId), did: dev.id }
  );
  return {
    ok: true,
    live: true,
    development: dev.headline,
    paths: rows.map((r) => ({
      steps: [
        { from: dev.headline, relationship: `TESTS (${r.effect}, ${Math.round(Number(r.confidence) * 100)}% confidence)`, to: r.assumption },
        { from: r.assumption, relationship: 'is depended on by', to: r.ambition },
      ],
      reason: r.reason,
      story: r.story,
    })),
    summaryNote: rows.length === 0 ? 'No stored link connects this development to that ambition. Say so plainly.' : `${rows.length} stored path${rows.length === 1 ? '' : 's'}.`,
  };
}

export function liveRelatedEvidence(userId: string, developmentId: string, relate: RelateService = getRelate()) {
  const founder = founderOf(userId, relate);
  const dev = developmentOf(developmentId, relate);
  const related = findRelatedEvidence(relate, { developmentId: dev.id, founderId: founder.id, k: 5 });
  return {
    ok: true,
    live: true,
    development: dev.headline,
    related,
    summaryNote: related.length === 0
      ? 'No earlier development that is semantically close has tested your assumptions. Say so plainly.'
      : 'These earlier developments are close in meaning and already tested your assumptions. Similarity is a ranking signal, not a probability.',
  };
}

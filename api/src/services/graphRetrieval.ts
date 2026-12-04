import type { RelateService } from '../lib/relate';
import { GRAPH_LABELS } from '../lib/relate';

/**
 * Hybrid retrieval on the Reality Graph: a vector index finds where a development enters the graph,
 * then relationship traversal finds who is exposed. Both run inside one embedded Relate query.
 *
 * Why both: curated AFFECTS edges only exist for events someone modelled by hand. A real article has no
 * edge yet, but it does have an embedding, so similarity finds the market factors it is about and the
 * graph (PROPAGATES_TO, COVERS, DEPENDS_ON, PURSUES) says whose assumptions and ambitions that touches.
 */

export const EMBEDDING_DIMENSIONS = 768;

/**
 * Similarity floors, measured by "npm run eval:graph" on eval/factor-cases.json (results in eval/graph-results.json).
 * New text embedded as a query and stored developments embedded as documents have different score distributions, so
 * each path has its own floor, chosen on the calibrate half of the cases. Recalibrate when the embedding model changes.
 */
export const DEFAULT_FLOOR = { query: 0.8, document: 0.88 } as const;
export const FACTOR_INDEX = 'factor_embedding';
export const DEVELOPMENT_INDEX = 'development_embedding';
export const STORY_INDEX = 'story_embedding';
export const AMBITION_INDEX = 'ambition_embedding';
export const MEMORY_INDEX = 'memory_embedding';

/**
 * Uniqueness constraints make the idempotent MERGE seed and concurrent agent writes safe: a second writer
 * cannot create a duplicate node with the same id. Vector indexes serve similarity search. Idempotent.
 */
export function ensureGraphSchema(relate: RelateService, dimensions = EMBEDDING_DIMENSIONS): void {
  for (const label of Object.values(GRAPH_LABELS)) {
    relate.executeWrite(`CREATE CONSTRAINT ${label.toLowerCase()}_id_unique IF NOT EXISTS FOR (n:${label}) REQUIRE n.id IS UNIQUE`);
  }
  const vectorIndex = (name: string, label: string) =>
    relate.executeWrite(
      `CREATE VECTOR INDEX ${name} IF NOT EXISTS FOR (n:${label}) ON n.embedding
       OPTIONS {indexConfig: {\`vector.dimensions\`: ${Math.trunc(dimensions)}, \`vector.similarity_function\`: 'cosine'}}`
    );
  vectorIndex(FACTOR_INDEX, GRAPH_LABELS.MARKET_FACTOR);
  vectorIndex(DEVELOPMENT_INDEX, GRAPH_LABELS.DEVELOPMENT);
  vectorIndex(STORY_INDEX, GRAPH_LABELS.STORY);
  vectorIndex(AMBITION_INDEX, GRAPH_LABELS.AMBITION);
  vectorIndex(MEMORY_INDEX, GRAPH_LABELS.MEMORY);
}

/** Text that represents a node for embedding; kept here so the embed script and tests agree. */
export function embeddingText(node: { name?: string; category?: string; headline?: string; mechanisms?: string[] }): string {
  if (node.headline) return [node.headline, ...(node.mechanisms ?? [])].join('. ');
  return `${node.name ?? ''} (${(node.category ?? '').replace(/_/g, ' ')})`;
}

export function setEmbedding(
  relate: RelateService,
  label: 'MarketFactor' | 'Development' | 'Ambition',
  id: string,
  vector: number[],
  dimensions = EMBEDDING_DIMENSIONS
): void {
  if (vector.length !== dimensions) throw new Error(`Embedding for ${id} has ${vector.length} dimensions, expected ${dimensions}.`);
  relate.executeWrite(`MATCH (n:${label} {id: $id}) SET n.embedding = vector($v, ${Math.trunc(dimensions)}, FLOAT32)`, { id, v: vector });
}

/**
 * The person's active, unexpired ambitions closest to a vector, by Relate's vector index. Similarity is plain cosine (the index scores
 * (1 + cosine) / 2). The index is shared by all people, so it is asked for more than needed and filtered to this person afterwards.
 */
export function matchAmbitions(relate: RelateService, userId: string, vector: number[], limit: number): Array<{ id: string; title: string; priority: number; similarity: number }> {
  if (vector.length !== EMBEDDING_DIMENSIONS) throw new Error(`Ambition query has ${vector.length} dimensions, expected ${EMBEDDING_DIMENSIONS}.`);
  const now = new Date().toISOString();
  const total = Number(relate.query<{ n: number }>('MATCH (a:Ambition) RETURN count(a) AS n')[0]?.n ?? 0);
  for (let k = Math.max(limit * 8, 32); ; k *= 4) {
    const rows = relate
      .query<{ id: string; title: string; rank: number; score: number }>(
        `CALL db.index.vector.queryNodes('${AMBITION_INDEX}', $k, $v) YIELD node, score
         WHERE node.ownerUserId = $uid AND node.status = 'active' AND (node.expiresAt = '' OR node.expiresAt > $now)
         RETURN node.id AS id, node.title AS title, node.priorityRank AS rank, score ORDER BY score DESC LIMIT $limit`,
        { k, v: vector, uid: userId, now, limit },
      )
      .map((r) => ({ id: r.id.replace(/^amb_/, ''), title: r.title, priority: Number(r.rank), similarity: 2 * Number(r.score) - 1 }));
    if (rows.length >= limit || k >= total) return rows;
  }
}

export interface ExposureOptions {
  /** Use the stored embedding of this development (no embedding API needed). */
  developmentId?: string;
  /** Or an embedding of any text, computed by the caller. */
  vector?: number[];
  /** Tenant boundary: only this founder's ambitions are returned. Callers derive it from the session, never from input. */
  founderId?: string;
  /** Entry factors taken from the vector index. */
  k?: number;
  /** Maximum PROPAGATES_TO hops from an entry factor. */
  maxHops?: number;
  /** Ignore entry factors less similar than this (cosine). Defaults to DEFAULT_FLOOR for the path: query text or a stored development. */
  minScore?: number;
  /** Keep only entry factors within this much of the best match. Embedding scores cluster high, so an absolute cutoff alone admits noise. */
  margin?: number;
}

export interface ExposureRow {
  founderId: string;
  founderName: string;
  ambitionId: string;
  ambitionTitle: string;
  assumptionId: string;
  assumption: string;
  entryFactorId: string;
  entryFactor: string;
  /** Cosine similarity between the development and the entry factor. */
  similarity: number;
  /** The factor the assumption actually covers; equals the entry factor when hops is 0. */
  coveredFactorId: string;
  coveredFactor: string;
  hops: number;
  /** similarity multiplied by every PROPAGATES_TO weight on the way; a ranking signal, not a probability. */
  strength: number;
  /** True when an AFFECTS edge (curated, or extracted by the model) already links the development to the entry factor. */
  curated: boolean;
  /** How the development entered the factor layer: nearest factors by embedding, or factors the model named for this article. */
  via: 'similarity' | 'extracted';
}

interface RawRow {
  entryId: string; entryName: string; score: number; coveredId: string; coveredName: string; hops: number; weights: unknown;
  assumptionId: string; assumption: string; ambitionId: string; ambitionTitle: string; founderId: string; founderName: string;
}

export function findExposure(relate: RelateService, opts: ExposureOptions): ExposureRow[] {
  const k = Math.min(Math.max(Math.trunc(opts.k ?? 3), 1), 10);
  const hops = Math.min(Math.max(Math.trunc(opts.maxHops ?? 2), 0), 4);
  const minScore = opts.minScore ?? (opts.developmentId ? DEFAULT_FLOOR.document : DEFAULT_FLOOR.query);

  let query: unknown = opts.vector ? { v: opts.vector } : null;
  if (opts.developmentId) {
    const stored = relate.query<{ e: unknown }>('MATCH (d:Development {id: $id}) RETURN d.embedding AS e', { id: opts.developmentId })[0]?.e;
    if (!stored) throw new Error(`Development "${opts.developmentId}" has no embedding. Run "npm run graph:embed" first.`);
    query = stored;
  }
  if (!query) throw new Error('findExposure needs developmentId or vector.');

  const vec = opts.developmentId
    ? (query as never)
    : (relate.query<{ q: unknown }>(`RETURN vector($v, ${EMBEDDING_DIMENSIONS}, FLOAT32) AS q`, { v: opts.vector! })[0].q as never);

  const rows = relate.query<RawRow>(
    `CALL db.index.vector.queryNodes('${FACTOR_INDEX}', $k, $vec) YIELD node AS entry, score
     WHERE score >= $minScore
     MATCH path = (entry)-[:PROPAGATES_TO*0..${hops}]->(covered:MarketFactor)
     MATCH (covered)<-[:COVERS]-(a:Assumption)<-[:DEPENDS_ON]-(amb:Ambition)<-[:PURSUES]-(f:Founder)
     WHERE $founderId IS NULL OR f.id = $founderId
     RETURN entry.id AS entryId, entry.name AS entryName, score, covered.id AS coveredId, covered.name AS coveredName,
            length(path) AS hops, [r IN relationships(path) | r.weight] AS weights,
            a.id AS assumptionId, a.statement AS assumption, amb.id AS ambitionId, amb.title AS ambitionTitle,
            f.id AS founderId, f.name AS founderName`,
    { k, vec, minScore, founderId: opts.founderId ?? null }
  );

  const curated = new Set<string>(
    opts.developmentId
      ? relate.query<{ id: string }>('MATCH (:Development {id: $id})-[:AFFECTS]->(m:MarketFactor) RETURN m.id AS id', { id: opts.developmentId }).map((r) => r.id)
      : []
  );

  const best = rows.reduce((m, r) => Math.max(m, Number(r.score)), 0);
  const margin = opts.margin ?? 0.03;
  const toRow = (r: RawRow, via: ExposureRow['via']): ExposureRow => {
    const weights = (Array.isArray(r.weights) ? r.weights : []).map((w) => (typeof w === 'number' ? w : 1));
    const similarity = Number(r.score);
    return {
      founderId: r.founderId, founderName: r.founderName, ambitionId: r.ambitionId, ambitionTitle: r.ambitionTitle,
      assumptionId: r.assumptionId, assumption: r.assumption, entryFactorId: r.entryId, entryFactor: r.entryName,
      similarity, coveredFactorId: r.coveredId, coveredFactor: r.coveredName, hops: Number(r.hops),
      strength: weights.reduce((acc, w) => acc * w, similarity), curated: curated.has(r.entryId), via,
    };
  };
  // Factors the model named for this article (AFFECTS source 'llm') are entry points too; their 'similarity' is the fixed extraction confidence, so no margin applies.
  const named = opts.developmentId
    ? relate.query<RawRow>(
        `MATCH (:Development {id: $id})-[aff:AFFECTS]->(entry:MarketFactor) WHERE aff.source = 'llm'
         MATCH path = (entry)-[:PROPAGATES_TO*0..${hops}]->(covered:MarketFactor)
         MATCH (covered)<-[:COVERS]-(a:Assumption)<-[:DEPENDS_ON]-(amb:Ambition)<-[:PURSUES]-(f:Founder)
         WHERE $founderId IS NULL OR f.id = $founderId
         RETURN entry.id AS entryId, entry.name AS entryName, aff.confidence AS score, covered.id AS coveredId, covered.name AS coveredName,
                length(path) AS hops, [r IN relationships(path) | r.weight] AS weights,
                a.id AS assumptionId, a.statement AS assumption, amb.id AS ambitionId, amb.title AS ambitionTitle,
                f.id AS founderId, f.name AS founderName`,
        { id: opts.developmentId, founderId: opts.founderId ?? null }
      )
    : [];
  const byKey = new Map<string, ExposureRow>();
  for (const row of [...rows.filter((r) => Number(r.score) >= best - margin).map((r) => toRow(r, 'similarity')), ...named.map((r) => toRow(r, 'extracted'))]) {
    const key = `${row.assumptionId}|${row.entryFactorId}|${row.coveredFactorId}`;
    if (!byKey.has(key) || row.strength > byKey.get(key)!.strength) byKey.set(key, row);
  }
  return [...byKey.values()].sort((a, b) => b.strength - a.strength);
}

export interface RelatedEvidenceRow {
  developmentId: string;
  headline: string;
  similarity: number;
  assumptionId: string;
  assumption: string;
  ambitionId: string;
  ambition: string;
  effect: string;
  confidence: number;
}

/**
 * Hybrid retrieval over a real user's evidence: earlier developments whose embeddings are close to this one, then the
 * assumptions of this founder that they tested. It answers "has something like this already tested my plan?" without
 * relying on both articles having been grouped into the same story.
 */
export function findRelatedEvidence(
  relate: RelateService,
  opts: { developmentId: string; founderId: string; k?: number; minScore?: number }
): RelatedEvidenceRow[] {
  const k = Math.min(Math.max(Math.trunc(opts.k ?? 5), 1), 20);
  // shortcut: 0.8 is NOT measured. The benchmark scores development-to-factor similarity, not development-to-development; calibrate on labelled real developments.
  const minScore = opts.minScore ?? 0.8;
  const vec = relate.query<{ e: unknown }>('MATCH (d:Development {id: $id}) RETURN d.embedding AS e', { id: opts.developmentId })[0]?.e;
  if (!vec) return [];
  return relate
    .query<RelatedEvidenceRow>(
      `CALL db.index.vector.queryNodes('${DEVELOPMENT_INDEX}', ${k + 1}, $vec) YIELD node AS d, score
       WHERE d.id <> $id AND score >= $minScore
       MATCH (d)-[t:TESTS]->(s:Assumption)<-[:DEPENDS_ON]-(a:Ambition)<-[:PURSUES]-(:Founder {id: $fid})
       RETURN d.id AS developmentId, d.headline AS headline, score AS similarity, s.id AS assumptionId, s.statement AS assumption,
              a.id AS ambitionId, a.title AS ambition, t.effect AS effect, t.confidence AS confidence
       ORDER BY score DESC`,
      { vec: vec as never, id: opts.developmentId, minScore, fid: opts.founderId }
    )
    .map((r) => ({ ...r, similarity: Number(r.similarity), confidence: Number(r.confidence) }));
}

/** Every market factor ranked by cosine similarity to a vector. Used by the benchmark; findExposure does the same inside one query. */
export function rankFactors(relate: RelateService, vector: number[]): Array<{ id: string; name: string; score: number }> {
  const vec = relate.query<{ q: unknown }>(`RETURN vector($v, ${EMBEDDING_DIMENSIONS}, FLOAT32) AS q`, { v: vector })[0].q;
  return relate
    .query<{ id: string; name: string; score: number }>(
      `CALL db.index.vector.queryNodes('${FACTOR_INDEX}', 50, $vec) YIELD node, score RETURN node.id AS id, node.name AS name, score ORDER BY score DESC`,
      { vec: vec as never }
    )
    .map((r) => ({ ...r, score: Number(r.score) }));
}

export interface SharedFactorRow {
  assumptionId: string;
  assumption: string;
  factorId: string;
  factor: string;
  /** Other real plans covering the same factor. A count only: nothing about those plans or their owners leaves the graph. */
  otherPlans: number;
  /** Latest real articles that AFFECT this factor, newest first (public news, not tenant data). */
  recentEvidence: Array<{ developmentId: string; headline: string }>;
}

/**
 * For each of this founder's assumptions, the factors it rests on, how many other real plans rest on the same factor, and the latest articles
 * that affect it. This needs shared factor nodes (entity resolution across users and articles), which a per-user table does not give.
 * The founder comes from the session, never from input.
 */
export function findSharedFactors(relate: RelateService, founderId: string): SharedFactorRow[] {
  const own = relate.query<{ aid: string; statement: string; fid: string; factor: string }>(
    `MATCH (:Founder {id: $fid})-[:PURSUES]->(:Ambition)-[:DEPENDS_ON]->(a:Assumption)-[:COVERS]->(m:MarketFactor)
     RETURN a.id AS aid, a.statement AS statement, m.id AS fid, m.name AS factor ORDER BY a.id, m.id`,
    { fid: founderId }
  );
  return own.map((r) => ({
    assumptionId: r.aid, assumption: r.statement, factorId: r.fid, factor: r.factor,
    otherPlans: Number(relate.query<{ n: number }>(
      `MATCH (o:Founder)-[:PURSUES]->(:Ambition)-[:DEPENDS_ON]->(:Assumption)-[:COVERS]->(:MarketFactor {id: $m})
       WHERE o.id <> $fid RETURN count(DISTINCT o) AS n`,
      { m: r.fid, fid: founderId }
    )[0]?.n ?? 0),
    recentEvidence: relate.query<{ id: string; headline: string }>(
      `MATCH (d:Development)-[:AFFECTS]->(:MarketFactor {id: $m}) WHERE d.headline IS NOT NULL
       RETURN d.id AS id, d.headline AS headline ORDER BY d.publishedAt DESC LIMIT 3`,
      { m: r.fid }
    ).map((d) => ({ developmentId: d.id, headline: d.headline })),
  }));
}

export interface SharedBet {
  rootId: string;
  root: string;
  assumptions: Array<{ id: string; statement: string; /** PROPAGATES_TO hops from the root to the factor this assumption covers; 0 when it covers the root itself. */ hops: number }>;
}
export interface PlanBets {
  ambitionId: string;
  ambitionTitle: string;
  /** Assumptions in this plan that have at least one factor link. */
  linked: number;
  /** Assumptions with no factor link yet: not analysed, not independent. */
  unlinked: number;
  /** One entry per underlying bet; a bet with two or more assumptions is a shared one. */
  bets: SharedBet[];
}
export interface RootReach { assumptionId: string; statement: string; rootId: string; root: string; hops: number }

/**
 * Greedy cover: repeatedly take the factor that, within `maxHops` of propagation, reaches the most assumptions not yet grouped (ties go to the
 * nearest, then the name), so "five assumptions" collapse to the few conditions that really move them. Assumptions no shared factor reaches stay alone.
 */
export function groupBets(reach: RootReach[]): SharedBet[] {
  const byRoot = new Map<string, { root: string; items: Map<string, RootReach> }>();
  const own = new Map<string, RootReach>();
  for (const r of reach) {
    const entry = byRoot.get(r.rootId) ?? { root: r.root, items: new Map() };
    const prev = entry.items.get(r.assumptionId);
    if (!prev || r.hops < prev.hops) entry.items.set(r.assumptionId, r);
    byRoot.set(r.rootId, entry);
    if (r.hops === 0 && (!own.has(r.assumptionId) || r.root < own.get(r.assumptionId)!.root)) own.set(r.assumptionId, r);
  }
  const left = new Set(reach.map((r) => r.assumptionId));
  const bets: SharedBet[] = [];
  while (left.size > 0) {
    let best: { id: string; root: string; items: RootReach[] } | null = null;
    for (const [id, { root, items }] of byRoot) {
      const mine = [...items.values()].filter((i) => left.has(i.assumptionId));
      const cost = (xs: RootReach[]) => xs.reduce((n, x) => n + x.hops, 0);
      if (mine.length > 1 && (!best || mine.length > best.items.length || (mine.length === best.items.length && (cost(mine) < cost(best.items) || (cost(mine) === cost(best.items) && root < best.root))))) best = { id, root, items: mine };
    }
    if (!best) {
      for (const id of [...left].sort()) { const o = own.get(id)!; bets.push({ rootId: o.rootId, root: o.root, assumptions: [{ id, statement: o.statement, hops: 0 }] }); }
      break;
    }
    bets.push({ rootId: best.id, root: best.root, assumptions: best.items.map((i) => ({ id: i.assumptionId, statement: i.statement, hops: i.hops })).sort((a, b) => a.hops - b.hops || a.id.localeCompare(b.id)) });
    for (const i of best.items) left.delete(i.assumptionId);
  }
  return bets.sort((a, b) => b.assumptions.length - a.assumptions.length || a.root.localeCompare(b.root));
}

/**
 * For each of a founder's plans, which assumptions quietly rest on the same upstream factor: a common-ancestor traversal over
 * `PROPAGATES_TO*0..maxHops -> COVERS`. Only reviewed (curated) propagation edges count: a bet is a structural claim and must not rest on
 * unreviewed model proposals. The founder comes from the session, never from input.
 */
export function findSharedBets(relate: RelateService, founderId: string, maxHops = 2): PlanBets[] {
  const hops = Math.min(Math.max(Math.trunc(maxHops), 0), 3);
  const plans = relate.query<{ id: string; title: string; total: number }>(
    `MATCH (:Founder {id: $fid})-[:PURSUES]->(amb:Ambition)-[:DEPENDS_ON]->(a:Assumption) RETURN amb.id AS id, amb.title AS title, count(a) AS total ORDER BY amb.id`,
    { fid: founderId }
  );
  const rows = relate.query<{ amb: string; aid: string; statement: string; rid: string; root: string; hops: number; src: unknown }>(
    `MATCH (:Founder {id: $fid})-[:PURSUES]->(amb:Ambition)-[:DEPENDS_ON]->(a:Assumption)-[:COVERS]->(c:MarketFactor)
     MATCH path = (root:MarketFactor)-[:PROPAGATES_TO*0..${hops}]->(c)
     RETURN amb.id AS amb, a.id AS aid, a.statement AS statement, root.id AS rid, root.name AS root, length(path) AS hops, [r IN relationships(path) | r.source] AS src`,
    { fid: founderId }
  );
  const reviewed = rows.filter((r) => (Array.isArray(r.src) ? r.src : []).every((s) => s == null || s === ''));
  return plans.map((p) => {
    const mine = reviewed.filter((r) => r.amb === p.id).map((r): RootReach => ({ assumptionId: r.aid, statement: r.statement, rootId: r.rid, root: r.root, hops: Number(r.hops) }));
    const linked = new Set(mine.map((m) => m.assumptionId)).size;
    return { ambitionId: p.id, ambitionTitle: p.title, linked, unlinked: Number(p.total) - linked, bets: groupBets(mine) };
  });
}

export interface ShockRow {
  ambitionId: string;
  ambitionTitle: string;
  assumptionId: string;
  assumption: string;
  coveredFactorId: string;
  coveredFactor: string;
  hops: number;
  /** Product of the reviewed PROPAGATES_TO weights along the strongest path; 1 when the assumption covers the shocked factor itself. A ranking signal, not a probability. */
  strength: number;
  /** The factors the shock passes through, from the shocked one to the covered one. */
  path: string[];
}
export interface ShockResult {
  factorId: string;
  /** The caller's own assumptions the shock reaches, strongest first. */
  mine: ShockRow[];
  /** Other real plans reached: counts only, nothing about them leaves the graph. */
  otherPlans: number;
  otherAssumptions: number;
}

/**
 * "What if this factor moves?" A weighted cascade: every reviewed `PROPAGATES_TO*0..maxHops` path from the factor, the strength of each as the
 * product of its edge weights, then every assumption that covers a factor on the way, ranked across the whole store. The caller sees their own
 * assumptions; every other real plan appears only as a count. The founder comes from the session, never from input.
 */
export function findShockCascade(relate: RelateService, factorId: string, founderId: string, maxHops = 3): ShockResult {
  const hops = Math.min(Math.max(Math.trunc(maxHops), 0), 4);
  const rows = relate.query<{ fid: string; amb: string; ambTitle: string; aid: string; statement: string; cid: string; cname: string; hops: number; w: unknown; src: unknown; names: unknown }>(
    `MATCH path = (root:MarketFactor {id: $id})-[:PROPAGATES_TO*0..${hops}]->(c:MarketFactor)
     MATCH (c)<-[:COVERS]-(a:Assumption)<-[:DEPENDS_ON]-(amb:Ambition)<-[:PURSUES]-(f:Founder)
     RETURN f.id AS fid, amb.id AS amb, amb.title AS ambTitle, a.id AS aid, a.statement AS statement,
            c.id AS cid, c.name AS cname, length(path) AS hops, [r IN relationships(path) | r.weight] AS w,
            [r IN relationships(path) | r.source] AS src, [n IN nodes(path) | n.name] AS names`,
    { id: factorId }
  );
  const best = new Map<string, ShockRow & { founder: string }>();
  for (const r of rows) {
    if (!(Array.isArray(r.src) ? r.src : []).every((s) => s == null || s === '')) continue; // reviewed edges only
    const strength = (Array.isArray(r.w) ? r.w : []).reduce<number>((acc, w) => acc * (typeof w === 'number' ? w : 1), 1);
    const prev = best.get(r.aid);
    if (prev && prev.strength >= strength) continue;
    best.set(r.aid, {
      ambitionId: r.amb, ambitionTitle: r.ambTitle, assumptionId: r.aid, assumption: r.statement, coveredFactorId: r.cid, coveredFactor: r.cname,
      hops: Number(r.hops), strength, path: Array.isArray(r.names) ? (r.names as string[]) : [], founder: r.fid,
    });
  }
  const all = [...best.values()];
  const others = all.filter((x) => x.founder !== founderId);
  return {
    factorId,
    mine: all.filter((x) => x.founder === founderId).sort((a, b) => b.strength - a.strength || a.assumptionId.localeCompare(b.assumptionId))
      .map(({ founder: _f, ...row }) => row),
    otherPlans: new Set(others.map((x) => x.founder)).size,
    otherAssumptions: others.length,
  };
}

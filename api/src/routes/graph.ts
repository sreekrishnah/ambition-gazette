import { Router } from 'express';
import { z } from 'zod';
import { errors } from '../lib/errors';
import { getRelate } from '../lib/relate';
import { requireAuthAnyId as requireAuth, route, userIdOf } from '../http/middleware';
import {
  findTenantAmbitionImpact,
  getAnonymizedCrossFounderPulse,
  getDevelopmentById,
  resolveFounderByUserId,
  getMyRealityGraph,
  getEventImpactGraph,
} from '../services/realityGraph';
import {
  getDevelopmentEvidence,
  getAssumptionContext,
  explainImpactPath,
} from '../services/graphAgentTools';
import { findExposure, findRelatedEvidence, findShockCascade, findSharedBets, findSharedFactors } from '../services/graphRetrieval';
import { getLivePlanGraph, listLiveDevelopments, prepareLiveUser } from '../services/liveGraph';
import { getBeliefLedger } from '../services/beliefLedger';
import { addLoopAction, getActionLoop } from '../services/actionLoop';
import { actionProvenance, unaddressedPressure } from '../services/graphActions';

const liveFor = prepareLiveUser;

const router = Router();

// All graph endpoints require authentication
router.use(requireAuth);

// The app sends the ids the dashboard shows (bare); graph nodes carry a prefix. Accept both.
const prefixed = (prefix: string, name: string) => z.string().trim().min(1, `${name} query parameter is required.`).transform((id) => (id.startsWith(prefix) ? id : `${prefix}${id}`));

const DevelopmentQuerySchema = z.object({
  developmentId: prefixed('dev_', 'developmentId'),
});

const FactorQuerySchema = z.object({
  factorId: z.string().trim().min(1, 'factorId query parameter is required.').max(80),
});

const AssumptionQuerySchema = z.object({
  assumptionId: z.string().trim().min(1, 'assumptionId query parameter is required.'),
});

const ExplainPathQuerySchema = z.object({
  developmentId: prefixed('dev_', 'developmentId'),
  ambitionId: prefixed('amb_', 'ambitionId'),
});

function parseQuery<T>(schema: z.ZodType<T>, query: unknown): T {
  const result = schema.safeParse(query);
  if (!result.success) {
    const detail = result.error.issues.map((i) => `${i.path.join('.') || 'query'}: ${i.message}`).join('; ');
    throw errors.validation(detail);
  }
  return result.data;
}

/**
 * GET /api/graph/tenant-impact?developmentId=...
 *
 * Secure tenant-isolated impact discovery:
 * - Derives founder identity strictly from authenticated JWT subject (userIdOf(req)).
 * - Rejects any parameter-based attempt to impersonate another founder.
 * - Returns only the authenticated founder's ambitions, assumptions, and direct/propagated factors.
 * - Retains full evidence provenance: confidence, mechanisms, weights, and evidence tiers.
 */
router.get(
  '/tenant-impact',
  route(async (req, res) => {
    const userId = userIdOf(req);
    const { developmentId } = parseQuery(DevelopmentQuerySchema, req.query);

    // Verify development exists in graph
    const development = getDevelopmentById(developmentId);
    if (!development) {
      throw errors.notFound('Development');
    }

    // Resolve corresponding graph Founder node from application user
    const founder = resolveFounderByUserId(userId);
    if (!founder) {
      throw errors.notFound('Founder profile for authenticated user');
    }

    const impacts = findTenantAmbitionImpact(founder.id, developmentId);

    res.json({
      success: true,
      founder: {
        id: founder.id,
        name: founder.name,
        industry: founder.industry,
      },
      development: {
        id: development.id,
        headline: development.headline,
        evidenceTier: development.evidenceTier,
        sourcePublisher: development.sourcePublisher ?? null,
        sourceUrl: development.sourceUrl ?? null,
      },
      impacts,
    });
  })
);

/**
 * GET /api/graph/cross-pulse?developmentId=...
 *
 * Privacy-preserving ecosystem pulse:
 * - Excludes the authenticated user's own Founder node.
 * - Never returns peer names, founder IDs, ambition titles, or private assumptions.
 * - Enforces k-anonymity (k >= 3):
 *   If fewer than 3 peers are impacted, suppresses peer count, industry list, and factor list
 *   to eliminate small-cohort linkage and re-identification risks.
 */
router.get(
  '/cross-pulse',
  route(async (req, res) => {
    const userId = userIdOf(req);
    const { developmentId } = parseQuery(DevelopmentQuerySchema, req.query);

    // Verify development exists in graph
    const development = getDevelopmentById(developmentId);
    if (!development) {
      throw errors.notFound('Development');
    }

    // Resolve requesting founder to exclude self from peer aggregate
    const founder = resolveFounderByUserId(userId);
    const requestingFounderId = founder ? founder.id : '';

    const pulse = getAnonymizedCrossFounderPulse(requestingFounderId, developmentId);

    res.json({
      success: true,
      developmentId: development.id,
      pulse,
    });
  })
);

/**
 * GET /api/graph/development-evidence?developmentId=...
 *
 * Grounded evidence retrieval for a development:
 * Returns headline, published date, source details,
 * and direct market factor links.
 */
router.get(
  '/development-evidence',
  route(async (req, res) => {
    const { developmentId } = parseQuery(DevelopmentQuerySchema, req.query);
    const evidence = getDevelopmentEvidence(developmentId);
    res.json({
      success: true,
      ...evidence,
    });
  })
);

/**
 * GET /api/graph/assumption-context?assumptionId=...
 *
 * Tenant-scoped assumption context:
 * Enforces ownership check against authenticated user's Founder node.
 * Rejects cross-tenant access.
 */
router.get(
  '/assumption-context',
  route(async (req, res) => {
    const userId = userIdOf(req);
    const { assumptionId } = parseQuery(AssumptionQuerySchema, req.query);
    const result = getAssumptionContext(userId, assumptionId);
    res.json({
      success: true,
      ...result,
    });
  })
);

/**
 * GET /api/graph/explain-path?developmentId=...&ambitionId=...
 *
 * Explains the causal impact path connecting a development to a user's ambition.
 * Enforces ambition ownership and returns direct vs. propagated edge mechanisms.
 */
router.get(
  '/explain-path',
  route(async (req, res) => {
    const userId = userIdOf(req);
    const { developmentId, ambitionId } = parseQuery(ExplainPathQuerySchema, req.query);
    const result = explainImpactPath(userId, developmentId, ambitionId);
    res.json({
      success: true,
      ...result,
    });
  })
);

/**
 * GET /api/graph/my-reality
 *
 * Returns the 3D Reality Graph for the authenticated founder:
 * includes founder, ambitions, assumptions, covered market factors,
 * connected world developments and sources, plus timeline stages and diff metrics.
 */
router.get(
  '/my-reality',
  route(async (req, res) => {
    const userId = userIdOf(req);
    const graph = (await liveFor(userId)) ? getLivePlanGraph(userId) : getMyRealityGraph(userId);
    res.json({
      success: true,
      graph,
    });
  })
);

/** GET /api/graph/my-developments: the signed-in user's own developments that tested their plan, for the explorer's picker. */
router.get(
  '/my-developments',
  route(async (req, res) => {
    const userId = userIdOf(req);
    await liveFor(userId);
    res.json({ success: true, developments: listLiveDevelopments(userId) });
  })
);


/**
 * GET /api/graph/belief-ledger
 * Each of the signed-in user's assumptions with the evidence that tested it, echoes merged into independent events.
 */
router.get(
  '/belief-ledger',
  route(async (req, res) => {
    const ledger = await getBeliefLedger(userIdOf(req));
    if (!ledger) throw errors.notFound('Plan for authenticated user');
    res.json({ success: true, ledger });
  })
);
/**
 * GET /api/graph/action-loop
 * Evidence Ledger bound to next actions: per ambition a stage, and per assumption its open actions or a suggested one.
 */
router.get(
  '/action-loop',
  route(async (req, res) => {
    const loop = await getActionLoop(userIdOf(req));
    if (!loop) throw errors.notFound('Plan for authenticated user');
    res.json({ success: true, ...loop });
  })
);

/**
 * GET /api/graph/action-provenance
 * Graph traversal: for each of the user's actions, the evidence (articles, outlets, effect, confidence) behind it, the triggering
 * article first; plus the challenged assumptions that no open action addresses.
 */
router.get(
  '/action-provenance',
  route(async (req, res) => {
    const userId = userIdOf(req);
    if (!(await liveFor(userId))) throw errors.notFound('Plan for authenticated user');
    const founder = resolveFounderByUserId(userId);
    if (!founder) throw errors.notFound('Plan for authenticated user');
    res.json({ success: true, actions: actionProvenance(getRelate(), founder.id), unaddressed: unaddressedPressure(getRelate(), founder.id) });
  })
);

/** POST /api/graph/action-loop/actions { assumptionId, title? }: one click to accept the suggested action, or add your own. */
router.post(
  '/action-loop/actions',
  route(async (req, res) => {
    const body = parseQuery(z.object({ assumptionId: z.string().uuid(), title: z.string().trim().min(3).max(240).optional(), key: z.string().trim().max(40).optional() }), req.body);
    res.json({ success: true, commitment: await addLoopAction(userIdOf(req), body) });
  })
);

/**
 * GET /api/graph/related-evidence?developmentId=...
 * Earlier developments with a similar embedding (vector index), then the founder's assumptions they tested.
 */
router.get(
  '/related-evidence',
  route(async (req, res) => {
    const userId = userIdOf(req);
    const { developmentId } = parseQuery(DevelopmentQuerySchema, req.query);
    if (!(await liveFor(userId))) throw errors.notFound('Founder profile for authenticated user');
    const founder = resolveFounderByUserId(userId);
    if (!founder || !getDevelopmentById(developmentId)) throw errors.notFound('Development');
    res.json({ success: true, related: findRelatedEvidence(getRelate(), { developmentId, founderId: founder.id }) });
  })
);

/**
 * GET /api/graph/event-impact/:developmentId
 * GET /api/graph/event-impact?developmentId=...
 *
 * Returns the focused causal impact 3D subgraph originating from a specific development,
 * propagating through root and coupled market factors to the authenticated founder's assumptions.
 */
const handleEventImpact = route(async (req, res) => {
  const userId = userIdOf(req);
  const rawDevId = req.params.developmentId ?? (typeof req.query.developmentId === 'string' ? req.query.developmentId : '');
  const devId = (Array.isArray(rawDevId) ? rawDevId[0] : (rawDevId ?? '')).trim();
  if (!devId) {
    throw errors.validation('developmentId is required as path or query parameter.');
  }

  // Verify development exists
  const development = getDevelopmentById(devId);
  if (!development) {
    throw errors.notFound('Development');
  }

  // A development of a user whose plan is in the graph is shown against that plan; anyone else sees it on the curated factor graph.
  let graph;
  if (await liveFor(userId)) {
    try {
      graph = getLivePlanGraph(userId, devId);
    } catch {
      throw errors.notFound('Development');
    }
  } else {
    graph = getEventImpactGraph(userId, devId);
  }
  res.json({
    success: true,
    graph,
  });
});

/**
 * GET /api/graph/exposure?developmentId=...
 *
 * Hybrid retrieval: the development's embedding selects the market factors it is about (vector index),
 * then PROPAGATES_TO / COVERS / DEPENDS_ON traversal returns the authenticated founder's exposed
 * assumptions and ambitions. The founder comes from the session, never from the request.
 */
router.get(
  '/exposure',
  route(async (req, res) => {
    const userId = userIdOf(req);
    const { developmentId } = parseQuery(DevelopmentQuerySchema, req.query);
    if (!getDevelopmentById(developmentId)) throw errors.notFound('Development');
    const founder = resolveFounderByUserId(userId);
    if (!founder) throw errors.notFound('Founder profile for authenticated user');
    res.json({ success: true, exposure: findExposure(getRelate(), { developmentId, founderId: founder.id }) });
  })
);

/**
 * GET /api/graph/shared-factors
 * The factors each of the caller's assumptions rests on, how many other real plans share them, and the latest articles affecting them.
 */
router.get(
  '/shared-factors',
  route(async (req, res) => {
    const founder = resolveFounderByUserId(userIdOf(req));
    if (!founder) throw errors.notFound('Founder profile for authenticated user');
    res.json({ success: true, factors: findSharedFactors(getRelate(), founder.id) });
  })
);

/**
 * GET /api/graph/shared-bets
 * Per plan, the assumptions that rest on the same upstream factor ("your 5 assumptions are really 2 bets"), using reviewed propagation edges only.
 */
router.get(
  '/shared-bets',
  route(async (req, res) => {
    const founder = resolveFounderByUserId(userIdOf(req));
    if (!founder) throw errors.notFound('Founder profile for authenticated user');
    // Ids are returned the way the action loop returns them (no graph prefix), so the app can join the two.
    const bare = (id: string) => id.replace(/^(amb|assm)_/, '');
    const plans = findSharedBets(getRelate(), founder.id).map((p) => ({
      ...p, ambitionId: bare(p.ambitionId), bets: p.bets.map((b) => ({ ...b, assumptions: b.assumptions.map((a) => ({ ...a, id: bare(a.id) })) })),
    }));
    res.json({ success: true, plans });
  })
);

/**
 * GET /api/graph/shock?factorId=mf_trade_tariffs
 * "What if this factor moves?": the caller's assumptions reached through reviewed propagation, strongest first, plus how many other real plans are reached.
 */
router.get(
  '/shock',
  route(async (req, res) => {
    const { factorId } = parseQuery(FactorQuerySchema, req.query);
    const founder = resolveFounderByUserId(userIdOf(req));
    if (!founder) throw errors.notFound('Founder profile for authenticated user');
    const relate = getRelate();
    if (relate.query('MATCH (m:MarketFactor {id: $id}) RETURN m.id AS id', { id: factorId }).length === 0) throw errors.notFound('Market factor');
    res.json({ success: true, ...findShockCascade(relate, factorId, founder.id) });
  })
);

router.get('/event-impact/:developmentId', handleEventImpact);
router.get('/event-impact', handleEventImpact);

export default router;

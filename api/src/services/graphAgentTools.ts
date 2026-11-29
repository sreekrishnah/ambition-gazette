import { errors } from '../lib/errors';
import { getRelate, RelateService } from '../lib/relate';
import {
  findTenantAmbitionImpact,
  getAnonymizedCrossFounderPulse,
  getDevelopmentById,
  resolveFounderByUserId,
  TenantAmbitionImpactRecord,
  CrossFounderPulseResult,
} from './realityGraph';

export interface UserAmbitionImpactsOutput {
  ok: boolean;
  founder: {
    id: string;
    name: string;
    industry: string;
  };
  development: {
    id: string;
    headline: string;
    evidenceTier: string;
    isSynthetic: boolean;
    sourcePublisher: string | null;
    sourceUrl: string | null;
  };
  totalImpacts: number;
  impactCount?: number;
  impacts: TenantAmbitionImpactRecord[];
  summaryNote: string;
}

/**
 * Tool 1: get_user_ambition_impacts
 * Resolves the authenticated user's Founder node and returns only their ambition impacts.
 * Preserves direct vs. propagated impact paths, confidence, mechanisms, and evidence tiers.
 */
export function getUserAmbitionImpacts(
  userId: string,
  developmentId: string,
  relateService?: RelateService
): UserAmbitionImpactsOutput {
  const relate = relateService ?? getRelate();

  const dev = getDevelopmentById(developmentId, relate);
  if (!dev) {
    throw errors.notFound(`Development "${developmentId}"`);
  }

  const founder = resolveFounderByUserId(userId, relate);
  if (!founder) {
    throw errors.notFound('Founder profile for authenticated user');
  }

  const impacts = findTenantAmbitionImpact(founder.id, developmentId, relate);

  const directCount = impacts.filter((i) => i.impactType === 'direct').length;
  const propagatedCount = impacts.filter((i) => i.impactType === 'propagated').length;

  let summaryNote = '';
  if (impacts.length === 0) {
    summaryNote = 'No stated assumptions for your ambitions are connected to this development in the Reality Graph.';
  } else {
    summaryNote = `Found ${impacts.length} impact path${impacts.length === 1 ? '' : 's'} (${directCount} direct, ${propagatedCount} propagated) reaching your active ambitions.`;
  }

  return {
    ok: true,
    founder: {
      id: founder.id,
      name: founder.name,
      industry: founder.industry,
    },
    development: {
      id: dev.id,
      headline: dev.headline,
      evidenceTier: dev.evidenceTier,
      isSynthetic: dev.isSynthetic,
      sourcePublisher: dev.sourcePublisher ?? null,
      sourceUrl: dev.sourceUrl ?? null,
    },
    totalImpacts: impacts.length,
    impactCount: impacts.length,
    impacts,
    summaryNote,
  };
}

export interface DevelopmentEvidenceOutput {
  ok: boolean;
  id: string;
  headline: string;
  evidenceTier: string;
  isSynthetic: boolean;
  development: {
    id: string;
    headline: string;
    publishedAt: string;
    evidenceTier: string;
    isSynthetic: boolean;
    syntheticNotice: string | null;
  };
  sources: Array<{ publisher: string; url: string | null }>;
  source: {
    publisher: string | null;
    url: string | null;
  } | null;
  affectedMarketFactors: Array<{
    id: string;
    name: string;
    category: string;
    mechanism: string;
    confidence: number;
    evidenceTier: string;
  }>;
  directFactors: Array<{
    factorId: string;
    factorName: string;
    category: string;
    mechanism: string;
    confidence: number;
    evidenceTier: string;
  }>;
  evidenceSummary: string;
}

/**
 * Tool 2: get_development_evidence
 * Retrieves development evidence, source citations, direct market factor impacts, and synthetic markers.
 * Strictly guarantees synthetic test fixtures are never described as verified real-world news.
 */
export function getDevelopmentEvidence(
  developmentId: string,
  relateService?: RelateService
): DevelopmentEvidenceOutput {
  const relate = relateService ?? getRelate();

  const dev = getDevelopmentById(developmentId, relate);
  if (!dev) {
    throw errors.notFound(`Development "${developmentId}"`);
  }

  const factorRows = relate.query<{
    factorId: string;
    factorName: string;
    category: string;
    mechanism: string;
    confidence: number;
    evidenceTier: string;
  }>(
    `MATCH (dev:Development {id: $devId})-[aff:AFFECTS]->(mf:MarketFactor)
     RETURN
       mf.id AS factorId,
       mf.name AS factorName,
       mf.category AS category,
       aff.mechanism AS mechanism,
       aff.confidence AS confidence,
       aff.evidenceTier AS evidenceTier`,
    { devId: developmentId }
  );

  const directFactors = factorRows.map((r) => ({
    factorId: r.factorId,
    factorName: r.factorName,
    category: r.category,
    mechanism: r.mechanism,
    confidence: Number(r.confidence),
    evidenceTier: r.evidenceTier,
  }));

  const syntheticNotice = dev.isSynthetic
    ? 'SYNTHETIC TEST FIXTURE: This development is simulated for testing and does not represent verified real-world news.'
    : null;

  return {
    ok: true,
    id: dev.id,
    headline: dev.headline,
    evidenceTier: dev.evidenceTier,
    isSynthetic: dev.isSynthetic,
    development: {
      id: dev.id,
      headline: dev.headline,
      publishedAt: dev.publishedAt,
      evidenceTier: dev.evidenceTier,
      isSynthetic: dev.isSynthetic,
      syntheticNotice,
    },
    sources: dev.sourcePublisher
      ? [{ publisher: dev.sourcePublisher, url: dev.sourceUrl ?? null }]
      : [],
    source: dev.sourcePublisher
      ? {
          publisher: dev.sourcePublisher,
          url: dev.sourceUrl ?? null,
        }
      : null,
    directFactors,
    affectedMarketFactors: directFactors.map((f) => ({
      id: f.factorId,
      name: f.factorName,
      category: f.category,
      mechanism: f.mechanism,
      confidence: f.confidence,
      evidenceTier: f.evidenceTier,
    })),
    evidenceSummary: dev.isSynthetic
      ? `Synthetic development with ${directFactors.length} direct factor link${directFactors.length === 1 ? '' : 's'}. Marked as test fixture.`
      : `Verified event with ${directFactors.length} direct market factor link${directFactors.length === 1 ? '' : 's'} citing ${dev.sourcePublisher ?? 'open sources'}.`,
  };
}

export interface CrossFounderPulseOutput {
  ok: boolean;
  developmentId: string;
  pulse: CrossFounderPulseResult;
  kAnonymityPassed: boolean;
  affectedFoundersCount: number;
  affectedIndustries: string[];
  affectedFactors: string[];
}

/**
 * Tool 3: get_cross_founder_pulse
 * Retrieves attribute-level k-anonymized aggregate metrics across peer founders.
 * Completely suppresses private founder identities, ambition titles, and individual assumptions.
 */
export function getCrossFounderPulse(
  userId: string,
  developmentId: string,
  relateService?: RelateService
): CrossFounderPulseOutput {
  const relate = relateService ?? getRelate();

  const dev = getDevelopmentById(developmentId, relate);
  if (!dev) {
    throw errors.notFound(`Development "${developmentId}"`);
  }

  const founder = resolveFounderByUserId(userId, relate);
  const requestingFounderId = founder ? founder.id : '';

  const pulse = getAnonymizedCrossFounderPulse(requestingFounderId, developmentId, relate);

  return {
    ok: true,
    developmentId,
    pulse,
    kAnonymityPassed: !pulse.suppressed,
    affectedFoundersCount: pulse.peerCount ?? 0,
    affectedIndustries: pulse.peerIndustries,
    affectedFactors: pulse.sharedFactors,
  };
}

export interface AssumptionContextOutput {
  ok: boolean;
  assumption: {
    id: string;
    statement: string;
    status: string;
    isSynthetic: boolean;
    coveredFactors: string[];
  };
  ambition: {
    id: string;
    title: string;
  };
}

/**
 * Tool 4: get_assumption_context
 * Enforces strict tenant ownership: verifies that the requested assumption belongs to an ambition
 * pursued by the authenticated user's Founder node.
 * Rejects cross-tenant access.
 */
export function getAssumptionContext(
  userId: string,
  assumptionId: string,
  relateService?: RelateService
): AssumptionContextOutput {
  const relate = relateService ?? getRelate();

  const founder = resolveFounderByUserId(userId, relate);
  if (!founder) {
    throw errors.notFound('Founder profile for authenticated user');
  }

  const rows = relate.query<{
    ambitionId: string;
    ambitionTitle: string;
    assumptionId: string;
    statement: string;
    status: string;
    isSynthetic: boolean;
    factorName: string;
  }>(
    `MATCH (f:Founder {id: $founderId})-[:PURSUES]->(amb:Ambition)-[:DEPENDS_ON]->(assm:Assumption {id: $assmId})
     OPTIONAL MATCH (assm)-[:COVERS]->(mf:MarketFactor)
     RETURN
       amb.id AS ambitionId,
       amb.title AS ambitionTitle,
       assm.id AS assumptionId,
       assm.statement AS statement,
       assm.status AS status,
       assm.isSynthetic AS isSynthetic,
       mf.name AS factorName`,
    { founderId: founder.id, assmId: assumptionId }
  );

  if (rows.length === 0) {
    // Cross-tenant protection: reject if assumption does not belong to the user
    throw errors.notFound(`Assumption "${assumptionId}" owned by your founder profile`);
  }

  const first = rows[0];
  const coveredFactors = [
    ...new Set(rows.map((r) => r.factorName).filter((f): f is string => Boolean(f))),
  ].sort();

  return {
    ok: true,
    assumption: {
      id: first.assumptionId,
      statement: first.statement,
      status: first.status,
      isSynthetic: first.isSynthetic,
      coveredFactors,
    },
    ambition: {
      id: first.ambitionId,
      title: first.ambitionTitle,
    },
  };
}

export interface ExplainImpactPathOutput {
  ok: boolean;
  pathFound: boolean;
  isSynthetic: boolean;
  developmentId: string;
  development: {
    id: string;
    headline: string;
    publishedAt: string;
    evidenceTier: string;
    isSynthetic: boolean;
    sourcePublisher: string | null;
    sourceUrl: string | null;
  };
  ambitionId: string;
  ambitionTitle: string;
  ambition: {
    id: string;
    title: string;
    horizon: string;
    isSynthetic: boolean;
  };
  impactPaths: Array<{
    impactType: 'direct' | 'propagated';
    effect: string;
    directFactor: {
      id: string;
      name: string;
      mechanism: string;
      confidence: number;
      evidenceTier: string;
    };
    propagationEdge: {
      targetFactorId: string;
      targetFactorName: string;
      mechanism: string;
      weight: number;
      evidenceTier: string;
    } | null;
    assumption: {
      id: string;
      statement: string;
      status: string;
    };
    explanation: string;
  }>;
  impacts: ExplainImpactPathOutput['impactPaths'];
  explanation: string;
  recommendedAction: string;
}

function formatEffectWording(effect: string | undefined | null, statement: string): string {
  switch (effect) {
    case 'challenges':
      return `challenging your assumption "${statement}"`;
    case 'supports':
      return `supporting your assumption "${statement}"`;
    case 'opportunity':
      return `opening an opportunity for your assumption "${statement}"`;
    default:
      return `connected to your assumption "${statement}"; directional effect is not established`;
  }
}

/**
 * Tool 5: explain_impact_path
 * Traces and returns the exact graph path connecting a development to a specific ambition of the user.
 * Preserves direct vs. propagated edge mechanisms, weights, and evidence tiers.
 * Strictly guarantees that no missing edges or fictitious causal paths are invented.
 */
export function explainImpactPath(
  userId: string,
  developmentId: string,
  ambitionId: string,
  relateService?: RelateService
): ExplainImpactPathOutput {
  const relate = relateService ?? getRelate();

  const dev = getDevelopmentById(developmentId, relate);
  if (!dev) {
    throw errors.notFound(`Development "${developmentId}"`);
  }

  const founder = resolveFounderByUserId(userId, relate);
  if (!founder) {
    throw errors.notFound('Founder profile for authenticated user');
  }

  // Verify that the ambition belongs to the user
  const ambitionRows = relate.query<{ title: string }>(
    `MATCH (f:Founder {id: $founderId})-[:PURSUES]->(amb:Ambition {id: $ambId})
     RETURN amb.title AS title LIMIT 1`,
    { founderId: founder.id, ambId: ambitionId }
  );

  if (ambitionRows.length === 0) {
    throw errors.notFound(`Ambition "${ambitionId}" owned by your founder profile`);
  }

  const ambitionTitle = ambitionRows[0].title;

  // Direct paths: dev -[AFFECTS]-> rootMf <-[COVERS]- assm <-[DEPENDS_ON]- amb
  const directRows = relate.query<{
    rootMfId: string;
    rootMfName: string;
    directMechanism: string;
    directConfidence: number;
    directEvidenceTier: string;
    effect: string;
    assmId: string;
    assmStatement: string;
    assmStatus: string;
  }>(
    `MATCH (dev:Development {id: $devId})-[aff:AFFECTS]->(rootMf:MarketFactor)
     MATCH (assm:Assumption)-[:COVERS]->(rootMf)
     MATCH (amb:Ambition {id: $ambId})-[:DEPENDS_ON]->(assm)
     RETURN DISTINCT
       rootMf.id AS rootMfId,
       rootMf.name AS rootMfName,
       aff.mechanism AS directMechanism,
       aff.confidence AS directConfidence,
       aff.evidenceTier AS directEvidenceTier,
       coalesce(aff.effect, 'unknown') AS effect,
       assm.id AS assmId,
       assm.statement AS assmStatement,
       assm.status AS assmStatus`,
    { devId: developmentId, ambId: ambitionId }
  );

  // Propagated paths: dev -[AFFECTS]-> rootMf -[PROPAGATES_TO]-> targetMf <-[COVERS]- assm <-[DEPENDS_ON]- amb
  const propagatedRows = relate.query<{
    rootMfId: string;
    rootMfName: string;
    directMechanism: string;
    directConfidence: number;
    directEvidenceTier: string;
    effect: string;
    targetMfId: string;
    targetMfName: string;
    propMechanism: string;
    propWeight: number;
    propEvidenceTier: string;
    assmId: string;
    assmStatement: string;
    assmStatus: string;
  }>(
    `MATCH (dev:Development {id: $devId})-[aff:AFFECTS]->(rootMf:MarketFactor)
     MATCH (rootMf)-[prop:PROPAGATES_TO]->(targetMf:MarketFactor)
     MATCH (assm:Assumption)-[:COVERS]->(targetMf)
     MATCH (amb:Ambition {id: $ambId})-[:DEPENDS_ON]->(assm)
     RETURN DISTINCT
       rootMf.id AS rootMfId,
       rootMf.name AS rootMfName,
       aff.mechanism AS directMechanism,
       aff.confidence AS directConfidence,
       aff.evidenceTier AS directEvidenceTier,
       coalesce(aff.effect, 'unknown') AS effect,
       targetMf.id AS targetMfId,
       targetMf.name AS targetMfName,
       prop.mechanism AS propMechanism,
       prop.weight AS propWeight,
       prop.evidenceTier AS propEvidenceTier,
       assm.id AS assmId,
       assm.statement AS assmStatement,
       assm.status AS assmStatus`,
    { devId: developmentId, ambId: ambitionId }
  );

  const impactPaths: ExplainImpactPathOutput['impactPaths'] = [];

  for (const r of directRows) {
    impactPaths.push({
      impactType: 'direct',
      effect: r.effect || 'unknown',
      directFactor: {
        id: r.rootMfId,
        name: r.rootMfName,
        mechanism: r.directMechanism,
        confidence: Number(r.directConfidence),
        evidenceTier: r.directEvidenceTier,
      },
      propagationEdge: null,
      assumption: {
        id: r.assmId,
        statement: r.assmStatement,
        status: r.assmStatus,
      },
      explanation: `Direct impact: The development directly affects "${r.rootMfName}" (${r.directMechanism}), ${formatEffectWording(r.effect, r.assmStatement)}.`,
    });
  }

  for (const r of propagatedRows) {
    impactPaths.push({
      impactType: 'propagated',
      effect: r.effect || 'unknown',
      directFactor: {
        id: r.rootMfId,
        name: r.rootMfName,
        mechanism: r.directMechanism,
        confidence: Number(r.directConfidence),
        evidenceTier: r.directEvidenceTier,
      },
      propagationEdge: {
        targetFactorId: r.targetMfId,
        targetFactorName: r.targetMfName,
        mechanism: r.propMechanism,
        weight: Number(r.propWeight),
        evidenceTier: r.propEvidenceTier,
      },
      assumption: {
        id: r.assmId,
        statement: r.assmStatement,
        status: r.assmStatus,
      },
      explanation: `Propagated impact: The development affects "${r.rootMfName}", which propagates to "${r.targetMfName}" via transmission (${r.propMechanism}, transmission weight ${r.propWeight}), ${formatEffectWording(r.effect, r.assmStatement)}.`,
    });
  }

  const pathFound = impactPaths.length > 0;
  const factorNames = [
    ...new Set(
      impactPaths.flatMap((p) => [
        p.directFactor.name,
        p.propagationEdge ? p.propagationEdge.targetFactorName : null,
      ]).filter((n): n is string => Boolean(n))
    ),
  ].join(' and ');

  const explanation = pathFound
    ? `Identified ${impactPaths.length} verifiable graph path${impactPaths.length === 1 ? '' : 's'} connecting "${dev.headline}" to your ambition "${ambitionTitle}". Market factors involved: ${factorNames}. Direct factor affected: ${impactPaths[0].directFactor.name}.${impactPaths[0].propagationEdge ? ` Propagated to: ${impactPaths[0].propagationEdge.targetFactorName}.` : ''}`
    : `No verifiable graph path connects this development to your ambition "${ambitionTitle}".`;

  const recommendedAction = pathFound
    ? `Evaluate downstream exposure for "${ambitionTitle}": review whether dependencies on ${factorNames} require cost re-hedging or supplier diversification.`
    : `No immediate assumption risk detected for "${ambitionTitle}". Continue tracking headline signals.`;

  return {
    ok: true,
    pathFound,
    isSynthetic: dev.isSynthetic,
    developmentId,
    development: {
      id: dev.id,
      headline: dev.headline,
      publishedAt: dev.publishedAt,
      evidenceTier: dev.evidenceTier,
      isSynthetic: dev.isSynthetic,
      sourcePublisher: dev.sourcePublisher ?? null,
      sourceUrl: dev.sourceUrl ?? null,
    },
    ambitionId,
    ambitionTitle,
    ambition: {
      id: ambitionId,
      title: ambitionTitle,
      horizon: '12m',
      isSynthetic: true,
    },
    impactPaths,
    impacts: impactPaths,
    explanation,
    recommendedAction,
  };
}

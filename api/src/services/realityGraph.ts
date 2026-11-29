import { RelateService, getRelate } from '../lib/relate';
import { ensureGraphSchema } from './graphRetrieval';

export type EvidenceTier =
  | 'verified_fact'
  | 'direct_evidence'
  | 'inferred_consequence'
  | 'synthetic_test_fixture';

export interface SeedGraphSummary {
  founders: number;
  ambitions: number;
  assumptions: number;
  marketFactors: number;
  developments: number;
  stories: number;
  sources: number;
  relationships: number;
}

export interface SyntheticFounderSeed {
  id: string;
  ownerUserId: string; // Canonical application user ownership mapping
  name: string;
  industry: string;
  isSynthetic: boolean;
  ambition: {
    id: string;
    title: string;
    horizon: string;
    priority: number;
    isSynthetic: boolean;
    assumptions: Array<{
      id: string;
      statement: string;
      status: 'holding' | 'watch' | 'challenged';
      isSynthetic: boolean;
      coveredFactorIds: string[];
    }>;
  };
}

export interface SyntheticMarketFactorSeed {
  id: string;
  name: string;
  category: string;
  propagatesTo?: Array<{
    targetFactorId: string;
    mechanism: string;
    weight: number;
    evidenceTier: EvidenceTier;
  }>;
}

export interface SyntheticEventSeed {
  story: {
    id: string;
    title: string;
    category: string;
    isSynthetic: boolean;
  };
  source: {
    id: string;
    publisher: string;
    url: string;
    publishedAt: string;
    isSynthetic: boolean;
  };
  development: {
    id: string;
    headline: string;
    publishedAt: string;
    evidenceTier: EvidenceTier;
    isSynthetic: boolean;
    affects: Array<{
      marketFactorId: string;
      mechanism: string;
      confidence: number;
      evidenceTier: EvidenceTier;
      effect?: 'challenges' | 'supports' | 'opportunity' | string;
    }>;
  };
}

/**
 * 5 Distinct Synthetic Founder Profiles with explicit user ownership
 * 1. Healthcare AI Founder (depends on data governance + inference compute cost)
 * 2. Enterprise AI SaaS Founder (depends on inference compute cost + cloud infra capacity)
 * 3. Industrial Robotics Founder (depends on edge semiconductor hardware supply + battery tariffs)
 * 4. FinTech Autonomous Trading AI Founder (depends on inference compute cost + cloud infra capacity)
 * 5. Autonomous Legal Tech AI Founder (depends on inference compute cost + cloud infra capacity)
 *
 * All synthetic nodes are explicitly tagged with `isSynthetic: true`.
 */
export const SYNTHETIC_FOUNDERS: SyntheticFounderSeed[] = [
  {
    id: 'founder_synth_healthcare_01',
    ownerUserId: 'user_synth_healthcare_01',
    name: 'Dr. Meera Rao (Synthetic)',
    industry: 'Healthcare AI & Clinical Diagnostics',
    isSynthetic: true,
    ambition: {
      id: 'amb_synth_healthcare_01',
      title: 'Deploy Clinical Diagnostic AI across 200 Hospital Networks',
      horizon: '24m',
      priority: 1,
      isSynthetic: true,
      assumptions: [
        {
          id: 'assm_synth_health_data',
          statement: 'Hospital cloud data governance policies allow secure federated inference APIs',
          status: 'holding',
          isSynthetic: true,
          coveredFactorIds: ['mf_healthcare_data_governance'],
        },
        {
          id: 'assm_synth_health_compute',
          statement: 'High-throughput medical imaging inference costs stay under $0.05 per scan',
          status: 'holding',
          isSynthetic: true,
          coveredFactorIds: ['mf_inference_compute_cost'],
        },
      ],
    },
  },
  {
    id: 'founder_synth_saas_02',
    ownerUserId: 'user_synth_saas_02',
    name: 'Alex Chen (Synthetic)',
    industry: 'Enterprise AI SaaS & Workflow Automation',
    isSynthetic: true,
    ambition: {
      id: 'amb_synth_saas_02',
      title: 'Scale Enterprise Autonomous Agent Platform to 500k Active Workflows',
      horizon: '12m',
      priority: 1,
      isSynthetic: true,
      assumptions: [
        {
          id: 'assm_synth_saas_tokens',
          statement: 'Large-model token inference costs drop by at least 30% annually',
          status: 'holding',
          isSynthetic: true,
          coveredFactorIds: ['mf_inference_compute_cost'],
        },
        {
          id: 'assm_synth_saas_infra',
          statement: 'Hyperscaler cloud infrastructure capacity remains unconstrained with sub-50ms latency',
          status: 'holding',
          isSynthetic: true,
          coveredFactorIds: ['mf_cloud_infra_capacity'],
        },
      ],
    },
  },
  {
    id: 'founder_synth_robotics_03',
    ownerUserId: 'user_synth_robotics_03',
    name: 'Vikram Patel (Synthetic)',
    industry: 'Industrial Robotics & Autonomous Logistics',
    isSynthetic: true,
    ambition: {
      id: 'amb_synth_robotics_03',
      title: 'Commercialize Autonomous Warehouse Logistics Fleet to 100 Fulfillment Centers',
      horizon: '18m',
      priority: 2,
      isSynthetic: true,
      assumptions: [
        {
          id: 'assm_synth_robotics_chips',
          statement: 'Edge AI accelerator chips maintain predictable 6-week delivery lead times',
          status: 'holding',
          isSynthetic: true,
          coveredFactorIds: ['mf_semiconductor_edge_supply'],
        },
        {
          id: 'assm_synth_robotics_battery',
          statement: 'Lithium battery cell import tariffs and supply chains remain stable',
          status: 'holding',
          isSynthetic: true,
          coveredFactorIds: ['mf_battery_import_tariff'],
        },
      ],
    },
  },
  {
    id: 'founder_synth_fintech_04',
    ownerUserId: 'user_synth_fintech_04',
    name: 'Siddharth Varma (Synthetic)',
    industry: 'Enterprise AI SaaS & Workflow Automation',
    isSynthetic: true,
    ambition: {
      id: 'amb_synth_fintech_04',
      title: 'Deploy Ultra-Low-Latency Autonomous Hedging Across 12 Exchanges',
      horizon: '12m',
      priority: 1,
      isSynthetic: true,
      assumptions: [
        {
          id: 'assm_synth_fintech_compute',
          statement: 'Sub-millisecond inference hosting costs remain predictable under burst volume',
          status: 'holding',
          isSynthetic: true,
          coveredFactorIds: ['mf_inference_compute_cost'],
        },
      ],
    },
  },
  {
    id: 'founder_synth_legal_05',
    ownerUserId: 'user_synth_legal_05',
    name: 'Sarah Jenkins (Synthetic)',
    industry: 'Enterprise AI SaaS & Workflow Automation',
    isSynthetic: true,
    ambition: {
      id: 'amb_synth_legal_05',
      title: 'Automate Global Regulatory Cross-Jurisdiction Briefs for 50 Enterprise Legal Teams',
      horizon: '18m',
      priority: 1,
      isSynthetic: true,
      assumptions: [
        {
          id: 'assm_synth_legal_compute',
          statement: 'Long-context reasoning inference pricing permits sustained continuous legal analysis',
          status: 'holding',
          isSynthetic: true,
          coveredFactorIds: ['mf_inference_compute_cost'],
        },
      ],
    },
  },
];

export const SYNTHETIC_MARKET_FACTORS: SyntheticMarketFactorSeed[] = [
  {
    id: 'mf_healthcare_data_governance',
    name: 'Healthcare Clinical Data Governance & Privacy Regulations',
    category: 'regulation',
  },
  {
    id: 'mf_cloud_infra_capacity',
    name: 'Hyperscaler Datacenter Capacity & Power Availability',
    category: 'infrastructure',
  },
  {
    id: 'mf_battery_import_tariff',
    name: 'Lithium Battery Cell Import Tariffs & Supply Chain',
    category: 'raw_materials',
  },
  {
    id: 'mf_inference_compute_cost',
    name: 'Cloud Inference GPU Rental & Compute Cost',
    category: 'compute_cost',
  },
  {
    id: 'mf_semiconductor_edge_supply',
    name: 'Edge AI Semiconductor & Hardware Controller Supply',
    category: 'hardware_supply',
  },
  {
    id: 'mf_advanced_packaging_foundry',
    name: 'Advanced Semiconductor Foundry & CoWoS Packaging Capacity',
    category: 'semiconductor_manufacturing',
    propagatesTo: [
      {
        targetFactorId: 'mf_inference_compute_cost',
        mechanism: 'Packaging shortages throttle server GPU production, inflating inference compute prices',
        weight: 0.88,
        evidenceTier: 'inferred_consequence',
      },
      {
        targetFactorId: 'mf_semiconductor_edge_supply',
        mechanism: 'Wafer substrate allocation shifts away from industrial edge controllers to priority clients',
        weight: 0.82,
        evidenceTier: 'inferred_consequence',
      },
    ],
  },
];

/**
 * Event 1: High-impact semiconductor packaging halt.
 * Multi-hop propagation reaching compute cost and edge hardware.
 * Reaches 4 distinct peer founders (cohort size >= 3, unsuppressed).
 */
export const SYNTHETIC_EVENT: SyntheticEventSeed = {
  story: {
    id: 'story_synth_semiconductor_packaging',
    title: 'Global Advanced Semiconductor Packaging & Substrate Constraints',
    category: 'technology',
    isSynthetic: true,
  },
  source: {
    id: 'src_synth_verification_wire',
    publisher: 'Global Technology Verification Wire (Synthetic Test Benchmark)',
    url: 'https://synthetic.ambitiongazette.internal/provenance/semiconductor-packaging-alert',
    publishedAt: '2026-11-22T08:00:00Z',
    isSynthetic: true,
  },
  development: {
    id: 'dev_synth_foundry_packaging_halt',
    headline: '[SYNTHETIC TEST EVENT] Tier-1 Foundry Suspends Next-Gen Packaging Shipments Due to Substrate Defect',
    publishedAt: '2026-11-22T09:30:00Z',
    evidenceTier: 'synthetic_test_fixture',
    isSynthetic: true,
    affects: [
      {
        marketFactorId: 'mf_advanced_packaging_foundry',
        mechanism: 'Immediate 4-month allocation freeze on high-density packaging and specialized carrier substrates',
        confidence: 0.94,
        evidenceTier: 'synthetic_test_fixture',
        effect: 'challenges',
      },
    ],
  },
};

/**
 * Event 2: Niche battery import tariff spike.
 * Affects only `mf_battery_import_tariff`.
 * Reaches only 1 founder (Vikram Patel, cohort size = 1, < 3, suppressed).
 */
export const SYNTHETIC_BATTERY_EVENT: SyntheticEventSeed = {
  story: {
    id: 'story_synth_battery_tariff',
    title: 'Global Clean Energy & Battery Raw Material Trade Restrictions',
    category: 'trade_policy',
    isSynthetic: true,
  },
  source: {
    id: 'src_synth_trade_bulletin',
    publisher: 'International Trade Regulatory Monitor (Synthetic Test Benchmark)',
    url: 'https://synthetic.ambitiongazette.internal/provenance/battery-tariff-alert',
    publishedAt: '2026-11-22T10:00:00Z',
    isSynthetic: true,
  },
  development: {
    id: 'dev_synth_battery_tariff_spike',
    headline: '[SYNTHETIC TEST EVENT] Specialized Lithium Cell Import Tariffs Increased by 45%',
    publishedAt: '2026-11-22T10:15:00Z',
    evidenceTier: 'synthetic_test_fixture',
    isSynthetic: true,
    affects: [
      {
        marketFactorId: 'mf_battery_import_tariff',
        mechanism: 'Emergency customs tariff enacted on imported industrial prism battery packs',
        confidence: 0.96,
        evidenceTier: 'synthetic_test_fixture',
        effect: 'challenges',
      },
    ],
  },
};

/**
 * Event 3: Source-less development benchmark to verify optional source matching.
 * Has no Source node or [:CITED_BY] relationship.
 * Directly affects `mf_cloud_infra_capacity`.
 */
export const SYNTHETIC_SOURCELESS_EVENT = {
  story: {
    id: 'story_synth_cloud_grid',
    title: 'Regional Datacenter Grid Upgrades',
    category: 'infrastructure',
    isSynthetic: true,
  },
  development: {
    id: 'dev_synth_cloud_grid_expansion',
    headline: '[SYNTHETIC TEST EVENT] Regional Power Utility Approves Dedicated Hyperscaler Substation',
    publishedAt: '2026-11-22T11:00:00Z',
    evidenceTier: 'synthetic_test_fixture' as EvidenceTier,
    isSynthetic: true,
    affects: [
      {
        marketFactorId: 'mf_cloud_infra_capacity',
        mechanism: 'Direct power allocation increases available server cluster slots',
        confidence: 0.91,
        evidenceTier: 'synthetic_test_fixture' as EvidenceTier,
        effect: 'supports',
      },
    ],
  },
};

/**
 * Idempotently seeds the Reality Graph using parameterized Cypher MERGE queries.
 * Safe to execute repeatedly without duplicating nodes or relationships.
 */
export async function seedRealityGraph(relateService?: RelateService): Promise<SeedGraphSummary> {
  const relate = relateService ?? getRelate();
  ensureGraphSchema(relate);

  // 1. Seed Market Factors & Propagations
  for (const factor of SYNTHETIC_MARKET_FACTORS) {
    relate.executeWrite(
      `MERGE (m:MarketFactor {id: $id})
       ON CREATE SET m.name = $name, m.category = $category
       ON MATCH SET m.name = $name, m.category = $category`,
      { id: factor.id, name: factor.name, category: factor.category }
    );
  }

  for (const factor of SYNTHETIC_MARKET_FACTORS) {
    if (factor.propagatesTo) {
      for (const prop of factor.propagatesTo) {
        relate.executeWrite(
          `MATCH (source:MarketFactor {id: $srcId})
           MATCH (target:MarketFactor {id: $tgtId})
           MERGE (source)-[r:PROPAGATES_TO]->(target)
           ON CREATE SET r.mechanism = $mechanism, r.weight = $weight, r.evidenceTier = $evidenceTier
           ON MATCH SET r.mechanism = $mechanism, r.weight = $weight, r.evidenceTier = $evidenceTier`,
          {
            srcId: factor.id,
            tgtId: prop.targetFactorId,
            mechanism: prop.mechanism,
            weight: prop.weight,
            evidenceTier: prop.evidenceTier,
          }
        );
      }
    }
  }

  // 2. Seed Founders, Ambitions, Assumptions, and Dependencies
  for (const f of SYNTHETIC_FOUNDERS) {
    relate.executeWrite(
      `MERGE (founder:Founder {id: $id})
       ON CREATE SET founder.ownerUserId = $ownerUserId, founder.name = $name, founder.industry = $industry, founder.isSynthetic = $isSynthetic
       ON MATCH SET founder.ownerUserId = $ownerUserId, founder.name = $name, founder.industry = $industry, founder.isSynthetic = $isSynthetic`,
      {
        id: f.id,
        ownerUserId: f.ownerUserId,
        name: f.name,
        industry: f.industry,
        isSynthetic: f.isSynthetic,
      }
    );

    relate.executeWrite(
      `MATCH (founder:Founder {id: $founderId})
       MERGE (amb:Ambition {id: $id})
       ON CREATE SET amb.title = $title, amb.horizon = $horizon, amb.priority = $priority, amb.isSynthetic = $isSynthetic
       ON MATCH SET amb.title = $title, amb.horizon = $horizon, amb.priority = $priority, amb.isSynthetic = $isSynthetic
       MERGE (founder)-[:PURSUES]->(amb)`,
      {
        founderId: f.id,
        id: f.ambition.id,
        title: f.ambition.title,
        horizon: f.ambition.horizon,
        priority: f.ambition.priority,
        isSynthetic: f.ambition.isSynthetic,
      }
    );

    for (const a of f.ambition.assumptions) {
      relate.executeWrite(
        `MATCH (amb:Ambition {id: $ambitionId})
         MERGE (assm:Assumption {id: $id})
         ON CREATE SET assm.statement = $statement, assm.status = $status, assm.isSynthetic = $isSynthetic
         ON MATCH SET assm.statement = $statement, assm.status = $status, assm.isSynthetic = $isSynthetic
         MERGE (amb)-[:DEPENDS_ON]->(assm)`,
        {
          ambitionId: f.ambition.id,
          id: a.id,
          statement: a.statement,
          status: a.status,
          isSynthetic: a.isSynthetic,
        }
      );

      for (const factorId of a.coveredFactorIds) {
        relate.executeWrite(
          `MATCH (assm:Assumption {id: $assumptionId})
           MATCH (mf:MarketFactor {id: $factorId})
           MERGE (assm)-[:COVERS]->(mf)`,
          {
            assumptionId: a.id,
            factorId,
          }
        );
      }
    }
  }

  // 3. Seed Stories, Sources, Developments, and Impacts
  const events = [SYNTHETIC_EVENT, SYNTHETIC_BATTERY_EVENT];

  for (const ev of events) {
    relate.executeWrite(
      `MERGE (st:Story {id: $id})
       ON CREATE SET st.title = $title, st.category = $category, st.isSynthetic = $isSynthetic
       ON MATCH SET st.title = $title, st.category = $category, st.isSynthetic = $isSynthetic`,
      {
        id: ev.story.id,
        title: ev.story.title,
        category: ev.story.category,
        isSynthetic: ev.story.isSynthetic,
      }
    );

    relate.executeWrite(
      `MERGE (src:Source {id: $id})
       ON CREATE SET src.publisher = $publisher, src.url = $url, src.publishedAt = $publishedAt, src.isSynthetic = $isSynthetic
       ON MATCH SET src.publisher = $publisher, src.url = $url, src.publishedAt = $publishedAt, src.isSynthetic = $isSynthetic`,
      {
        id: ev.source.id,
        publisher: ev.source.publisher,
        url: ev.source.url,
        publishedAt: ev.source.publishedAt,
        isSynthetic: ev.source.isSynthetic,
      }
    );

    relate.executeWrite(
      `MATCH (st:Story {id: $storyId})
       MATCH (src:Source {id: $sourceId})
       MERGE (dev:Development {id: $id})
       ON CREATE SET dev.headline = $headline, dev.publishedAt = $publishedAt, dev.evidenceTier = $evidenceTier, dev.isSynthetic = $isSynthetic
       ON MATCH SET dev.headline = $headline, dev.publishedAt = $publishedAt, dev.evidenceTier = $evidenceTier, dev.isSynthetic = $isSynthetic
       MERGE (dev)-[:PART_OF]->(st)
       MERGE (dev)-[:CITED_BY]->(src)`,
      {
        storyId: ev.story.id,
        sourceId: ev.source.id,
        id: ev.development.id,
        headline: ev.development.headline,
        publishedAt: ev.development.publishedAt,
        evidenceTier: ev.development.evidenceTier,
        isSynthetic: ev.development.isSynthetic,
      }
    );

    for (const aff of ev.development.affects) {
      relate.executeWrite(
        `MATCH (dev:Development {id: $devId})
         MATCH (mf:MarketFactor {id: $mfId})
         MERGE (dev)-[r:AFFECTS]->(mf)
         ON CREATE SET r.mechanism = $mechanism, r.confidence = $confidence, r.evidenceTier = $evidenceTier, r.effect = $effect
         ON MATCH SET r.mechanism = $mechanism, r.confidence = $confidence, r.evidenceTier = $evidenceTier, r.effect = $effect`,
        {
          devId: ev.development.id,
          mfId: aff.marketFactorId,
          mechanism: aff.mechanism,
          confidence: aff.confidence,
          evidenceTier: aff.evidenceTier,
          effect: aff.effect ?? 'challenges',
        }
      );
    }
  }

  // 4. Seed Source-less Development benchmark (has a story and affects, but NO Source node or CITED_BY edge)
  relate.executeWrite(
    `MERGE (st:Story {id: $id})
     ON CREATE SET st.title = $title, st.category = $category, st.isSynthetic = $isSynthetic
     ON MATCH SET st.title = $title, st.category = $category, st.isSynthetic = $isSynthetic`,
    {
      id: SYNTHETIC_SOURCELESS_EVENT.story.id,
      title: SYNTHETIC_SOURCELESS_EVENT.story.title,
      category: SYNTHETIC_SOURCELESS_EVENT.story.category,
      isSynthetic: SYNTHETIC_SOURCELESS_EVENT.story.isSynthetic,
    }
  );

  relate.executeWrite(
    `MATCH (st:Story {id: $storyId})
     MERGE (dev:Development {id: $id})
     ON CREATE SET dev.headline = $headline, dev.publishedAt = $publishedAt, dev.evidenceTier = $evidenceTier, dev.isSynthetic = $isSynthetic
     ON MATCH SET dev.headline = $headline, dev.publishedAt = $publishedAt, dev.evidenceTier = $evidenceTier, dev.isSynthetic = $isSynthetic
     MERGE (dev)-[:PART_OF]->(st)`,
    {
      storyId: SYNTHETIC_SOURCELESS_EVENT.story.id,
      id: SYNTHETIC_SOURCELESS_EVENT.development.id,
      headline: SYNTHETIC_SOURCELESS_EVENT.development.headline,
      publishedAt: SYNTHETIC_SOURCELESS_EVENT.development.publishedAt,
      evidenceTier: SYNTHETIC_SOURCELESS_EVENT.development.evidenceTier,
      isSynthetic: SYNTHETIC_SOURCELESS_EVENT.development.isSynthetic,
    }
  );

  for (const aff of SYNTHETIC_SOURCELESS_EVENT.development.affects) {
    relate.executeWrite(
      `MATCH (dev:Development {id: $devId})
       MATCH (mf:MarketFactor {id: $mfId})
       MERGE (dev)-[r:AFFECTS]->(mf)
       ON CREATE SET r.mechanism = $mechanism, r.confidence = $confidence, r.evidenceTier = $evidenceTier, r.effect = $effect
       ON MATCH SET r.mechanism = $mechanism, r.confidence = $confidence, r.evidenceTier = $evidenceTier, r.effect = $effect`,
      {
        devId: SYNTHETIC_SOURCELESS_EVENT.development.id,
        mfId: aff.marketFactorId,
        mechanism: aff.mechanism,
        confidence: aff.confidence,
        evidenceTier: aff.evidenceTier,
        effect: aff.effect ?? 'supports',
      }
    );
  }

  // Checkpoint to flush changes if persistent
  relate.checkpoint();

  // Summary counts without cross product
  const founders = relate.query<{ cnt: number }>('MATCH (f:Founder) RETURN count(f) AS cnt')[0]?.cnt ?? 0;
  const ambitions = relate.query<{ cnt: number }>('MATCH (a:Ambition) RETURN count(a) AS cnt')[0]?.cnt ?? 0;
  const assumptions = relate.query<{ cnt: number }>('MATCH (assm:Assumption) RETURN count(assm) AS cnt')[0]?.cnt ?? 0;
  const factors = relate.query<{ cnt: number }>('MATCH (mf:MarketFactor) RETURN count(mf) AS cnt')[0]?.cnt ?? 0;
  const developments = relate.query<{ cnt: number }>('MATCH (d:Development) RETURN count(d) AS cnt')[0]?.cnt ?? 0;
  const stories = relate.query<{ cnt: number }>('MATCH (st:Story) RETURN count(st) AS cnt')[0]?.cnt ?? 0;
  const sources = relate.query<{ cnt: number }>('MATCH (s:Source) RETURN count(s) AS cnt')[0]?.cnt ?? 0;
  const rels = relate.query<{ cnt: number }>('MATCH ()-[r]->() RETURN count(r) AS cnt')[0]?.cnt ?? 0;

  return {
    founders: Number(founders),
    ambitions: Number(ambitions),
    assumptions: Number(assumptions),
    marketFactors: Number(factors),
    developments: Number(developments),
    stories: Number(stories),
    sources: Number(sources),
    relationships: Number(rels),
  };
}

export interface FounderProfile {
  id: string;
  ownerUserId: string;
  name: string;
  industry: string;
  isSynthetic: boolean;
}

/**
 * Resolves a Founder node from the authenticated application user ID.
 * Strict boundary: never trust client-supplied founderId.
 */
export function resolveFounderByUserId(userId: string, relateService?: RelateService): FounderProfile | null {
  const relate = relateService ?? getRelate();
  const rows = relate.query<FounderProfile>(
    `MATCH (f:Founder)
     WHERE f.ownerUserId = $userId OR (f.ownerUserId IS NULL AND f.id = $userId)
     RETURN f.id AS id, f.ownerUserId AS ownerUserId, f.name AS name, f.industry AS industry, f.isSynthetic AS isSynthetic
     LIMIT 1`,
    { userId }
  );
  return rows[0] ?? null;
}

export interface DevelopmentNode {
  id: string;
  headline: string;
  publishedAt: string;
  evidenceTier: string;
  isSynthetic: boolean;
  sourcePublisher?: string;
  sourceUrl?: string;
}

/**
 * Fetches a development by ID to confirm existence and basic provenance.
 */
export function getDevelopmentById(developmentId: string, relateService?: RelateService): DevelopmentNode | null {
  const relate = relateService ?? getRelate();
  const rows = relate.query<DevelopmentNode>(
    `MATCH (dev:Development {id: $devId})
     OPTIONAL MATCH (dev)-[:CITED_BY]->(src:Source)
     RETURN
       dev.id AS id,
       dev.headline AS headline,
       dev.publishedAt AS publishedAt,
       dev.evidenceTier AS evidenceTier,
       dev.isSynthetic AS isSynthetic,
       src.publisher AS sourcePublisher,
       src.url AS sourceUrl
     LIMIT 1`,
    { devId: developmentId }
  );
  return rows[0] ?? null;
}

export interface CrossAmbitionImpactRecord {
  founderId: string;
  founderName: string;
  founderIndustry: string;
  ambitionId: string;
  ambitionTitle: string;
  assumptionId: string;
  assumptionStatement: string;
  directFactorId: string;
  directFactorName: string;
  affectedFactorId: string;
  affectedFactorName: string;
  impactType: 'direct' | 'propagated';
  effect: string;
  directConfidence: number;
  directEvidenceTier: string;
  directMechanism: string;
  propagationMechanism: string | null;
  propagationWeight: number;
  propagationEvidenceTier: string | null;
  developmentId: string;
  developmentHeadline: string;
  sourcePublisher: string | null;
  sourceUrl: string | null;
}

/**
 * INTERNAL ONLY: Traverses cross-ambition impact from a development across the entire graph.
 * Retains both direct impacts (length 0) and propagated impacts (length 1).
 * Uses OPTIONAL MATCH on Source so source-less developments retain their full impact paths.
 * NEVER expose raw results through tenant-facing HTTP endpoints!
 */
export function findCrossAmbitionImpact(developmentId: string, relateService?: RelateService): CrossAmbitionImpactRecord[] {
  const relate = relateService ?? getRelate();
  return relate.query<CrossAmbitionImpactRecord>(`
    MATCH (dev:Development {id: $devId})
    OPTIONAL MATCH (dev)-[:CITED_BY]->(src:Source)
    MATCH (dev)-[aff:AFFECTS]->(rootMf:MarketFactor)
    MATCH (assm:Assumption)-[:COVERS]->(rootMf)
    MATCH (amb:Ambition)-[:DEPENDS_ON]->(assm)
    MATCH (f:Founder)-[:PURSUES]->(amb)
    RETURN DISTINCT
      f.id AS founderId,
      f.name AS founderName,
      f.industry AS founderIndustry,
      amb.id AS ambitionId,
      amb.title AS ambitionTitle,
      assm.id AS assumptionId,
      assm.statement AS assumptionStatement,
      rootMf.id AS directFactorId,
      rootMf.name AS directFactorName,
      rootMf.id AS affectedFactorId,
      rootMf.name AS affectedFactorName,
      'direct' AS impactType,
      coalesce(aff.effect, 'unknown') AS effect,
      aff.confidence AS directConfidence,
      aff.evidenceTier AS directEvidenceTier,
      aff.mechanism AS directMechanism,
      null AS propagationMechanism,
      1.0 AS propagationWeight,
      null AS propagationEvidenceTier,
      dev.id AS developmentId,
      dev.headline AS developmentHeadline,
      src.publisher AS sourcePublisher,
      src.url AS sourceUrl
    UNION
    MATCH (dev:Development {id: $devId})
    OPTIONAL MATCH (dev)-[:CITED_BY]->(src:Source)
    MATCH (dev)-[aff:AFFECTS]->(rootMf:MarketFactor)
    MATCH (rootMf)-[prop:PROPAGATES_TO]->(targetMf:MarketFactor)
    MATCH (assm:Assumption)-[:COVERS]->(targetMf)
    MATCH (amb:Ambition)-[:DEPENDS_ON]->(assm)
    MATCH (f:Founder)-[:PURSUES]->(amb)
    RETURN DISTINCT
      f.id AS founderId,
      f.name AS founderName,
      f.industry AS founderIndustry,
      amb.id AS ambitionId,
      amb.title AS ambitionTitle,
      assm.id AS assumptionId,
      assm.statement AS assumptionStatement,
      rootMf.id AS directFactorId,
      rootMf.name AS directFactorName,
      targetMf.id AS affectedFactorId,
      targetMf.name AS affectedFactorName,
      'propagated' AS impactType,
      coalesce(aff.effect, 'unknown') AS effect,
      aff.confidence AS directConfidence,
      aff.evidenceTier AS directEvidenceTier,
      aff.mechanism AS directMechanism,
      prop.mechanism AS propagationMechanism,
      prop.weight AS propagationWeight,
      prop.evidenceTier AS propagationEvidenceTier,
      dev.id AS developmentId,
      dev.headline AS developmentHeadline,
      src.publisher AS sourcePublisher,
      src.url AS sourceUrl
  `, { devId: developmentId });
}

export interface TenantAmbitionImpactRecord {
  ambitionId: string;
  ambitionTitle: string;
  assumptionId: string;
  assumptionStatement: string;
  directFactorId: string;
  directFactorName: string;
  affectedFactorId: string;
  affectedFactorName: string;
  impactType: 'direct' | 'propagated';
  effect: string;
  directEvidence: {
    confidence: number;
    evidenceTier: string;
    mechanism: string;
  };
  propagationEvidence: {
    mechanism: string | null;
    weight: number;
    evidenceTier: string | null;
  };
  developmentHeadline: string;
  sourcePublisher: string | null;
  sourceUrl: string | null;
}

/**
 * Tenant-scoped impact query: returns full assumption & ambition impact strictly
 * for the authenticated founder.
 * Distinguishes direct impacts (path 0) from propagated impacts (path 1)
 * while preserving full confidence, mechanism, weight, and evidence tier provenance.
 * Uses OPTIONAL MATCH on Source so developments without a Source node still return impacts.
 */
export function findTenantAmbitionImpact(
  founderId: string,
  developmentId: string,
  relateService?: RelateService
): TenantAmbitionImpactRecord[] {
  const relate = relateService ?? getRelate();
  const rows = relate.query<{
    ambitionId: string;
    ambitionTitle: string;
    assumptionId: string;
    assumptionStatement: string;
    directFactorId: string;
    directFactorName: string;
    affectedFactorId: string;
    affectedFactorName: string;
    impactType: 'direct' | 'propagated';
    effect: string;
    directConfidence: number;
    directEvidenceTier: string;
    directMechanism: string;
    propagationMechanism: string | null;
    propagationWeight: number;
    propagationEvidenceTier: string | null;
    developmentHeadline: string;
    sourcePublisher: string | null;
    sourceUrl: string | null;
  }>(`
    MATCH (dev:Development {id: $devId})
    OPTIONAL MATCH (dev)-[:CITED_BY]->(src:Source)
    MATCH (dev)-[aff:AFFECTS]->(rootMf:MarketFactor)
    MATCH (assm:Assumption)-[:COVERS]->(rootMf)
    MATCH (amb:Ambition)-[:DEPENDS_ON]->(assm)
    MATCH (f:Founder {id: $founderId})-[:PURSUES]->(amb)
    RETURN DISTINCT
      amb.id AS ambitionId,
      amb.title AS ambitionTitle,
      assm.id AS assumptionId,
      assm.statement AS assumptionStatement,
      rootMf.id AS directFactorId,
      rootMf.name AS directFactorName,
      rootMf.id AS affectedFactorId,
      rootMf.name AS affectedFactorName,
      'direct' AS impactType,
      coalesce(aff.effect, 'unknown') AS effect,
      aff.confidence AS directConfidence,
      aff.evidenceTier AS directEvidenceTier,
      aff.mechanism AS directMechanism,
      null AS propagationMechanism,
      1.0 AS propagationWeight,
      null AS propagationEvidenceTier,
      dev.headline AS developmentHeadline,
      src.publisher AS sourcePublisher,
      src.url AS sourceUrl
    UNION
    MATCH (dev:Development {id: $devId})
    OPTIONAL MATCH (dev)-[:CITED_BY]->(src:Source)
    MATCH (dev)-[aff:AFFECTS]->(rootMf:MarketFactor)
    MATCH (rootMf)-[prop:PROPAGATES_TO]->(targetMf:MarketFactor)
    MATCH (assm:Assumption)-[:COVERS]->(targetMf)
    MATCH (amb:Ambition)-[:DEPENDS_ON]->(assm)
    MATCH (f:Founder {id: $founderId})-[:PURSUES]->(amb)
    RETURN DISTINCT
      amb.id AS ambitionId,
      amb.title AS ambitionTitle,
      assm.id AS assumptionId,
      assm.statement AS assumptionStatement,
      rootMf.id AS directFactorId,
      rootMf.name AS directFactorName,
      targetMf.id AS affectedFactorId,
      targetMf.name AS affectedFactorName,
      'propagated' AS impactType,
      coalesce(aff.effect, 'unknown') AS effect,
      aff.confidence AS directConfidence,
      aff.evidenceTier AS directEvidenceTier,
      aff.mechanism AS directMechanism,
      prop.mechanism AS propagationMechanism,
      prop.weight AS propagationWeight,
      prop.evidenceTier AS propagationEvidenceTier,
      dev.headline AS developmentHeadline,
      src.publisher AS sourcePublisher,
      src.url AS sourceUrl
  `, { founderId, devId: developmentId });

  return rows.map((r) => ({
    ambitionId: r.ambitionId,
    ambitionTitle: r.ambitionTitle,
    assumptionId: r.assumptionId,
    assumptionStatement: r.assumptionStatement,
    directFactorId: r.directFactorId,
    directFactorName: r.directFactorName,
    affectedFactorId: r.affectedFactorId,
    affectedFactorName: r.affectedFactorName,
    impactType: r.impactType,
    effect: r.effect || 'unknown',
    directEvidence: {
      confidence: Number(r.directConfidence),
      evidenceTier: r.directEvidenceTier,
      mechanism: r.directMechanism,
    },
    propagationEvidence: {
      mechanism: r.propagationMechanism,
      weight: Number(r.propagationWeight),
      evidenceTier: r.propagationEvidenceTier,
    },
    developmentHeadline: r.developmentHeadline,
    sourcePublisher: r.sourcePublisher ?? null,
    sourceUrl: r.sourceUrl ?? null,
  }));
}

export type CrossPulseSuppressionStatus = 'unrestricted' | 'suppressed_small_cohort';

export interface CrossFounderPulseResult {
  status: CrossPulseSuppressionStatus;
  suppressed: boolean;
  kThreshold: number;
  cohortBand: '<3' | '>=3';
  peerCount: number | null;
  peerIndustries: string[];
  sharedFactors: string[];
  hasRareAttributesSuppressed: boolean;
  message: string;
}

/**
 * Privacy-preserving cross-founder intelligence:
 * Returns ONLY aggregated anonymized metrics across peer founders.
 * Completely suppresses peer founder IDs, names, ambition titles, and assumption text!
 *
 * Enforces both cohort-level AND attribute-level k-anonymity (k >= 3):
 * 1. If total peerCount < 3, suppresses exact cohort count, industry breakdown, and factor lists
 *    to prevent small-cohort competitor re-identification.
 * 2. If peerCount >= 3, individually filters every industry and market factor: only attributes
 *    supported by >= 3 distinct peers are exposed; rare attributes (< 3 peers) are suppressed.
 */
export function getAnonymizedCrossFounderPulse(
  requestingFounderIdOrDevId: string,
  developmentIdOrRelate?: string | RelateService,
  relateService?: RelateService
): CrossFounderPulseResult {
  let requestingFounderId = '';
  let developmentId = '';
  let relate: RelateService;

  if (typeof developmentIdOrRelate === 'string') {
    requestingFounderId = requestingFounderIdOrDevId;
    developmentId = developmentIdOrRelate;
    relate = relateService ?? getRelate();
  } else {
    // 2-arg signature: (developmentId, relateService)
    developmentId = requestingFounderIdOrDevId;
    requestingFounderId = '';
    relate = (developmentIdOrRelate as RelateService) ?? relateService ?? getRelate();
  }

  const K_ANONYMITY_THRESHOLD = 3;

  const rows = relate.query<{
    peerId: string;
    peerIndustry: string;
    targetFactor: string;
  }>(`
    MATCH (dev:Development {id: $devId})-[:AFFECTS]->(rootMf:MarketFactor)
    OPTIONAL MATCH (rootMf)-[:PROPAGATES_TO]->(downstreamMf:MarketFactor)
    WITH dev, rootMf, downstreamMf
    UNWIND [rootMf, downstreamMf] AS targetMf
    WITH DISTINCT dev, targetMf
    WHERE targetMf IS NOT NULL
    MATCH (assm:Assumption)-[:COVERS]->(targetMf)
    MATCH (amb:Ambition)-[:DEPENDS_ON]->(assm)
    MATCH (peer:Founder)-[:PURSUES]->(amb)
    WHERE $founderId = '' OR peer.id <> $founderId
    RETURN DISTINCT
      peer.id AS peerId,
      peer.industry AS peerIndustry,
      targetMf.name AS targetFactor
  `, { founderId: requestingFounderId, devId: developmentId });

  const peerIds = new Set(rows.map((r) => r.peerId));
  const totalPeers = peerIds.size;

  if (totalPeers < K_ANONYMITY_THRESHOLD) {
    return {
      status: 'suppressed_small_cohort',
      suppressed: true,
      kThreshold: K_ANONYMITY_THRESHOLD,
      cohortBand: '<3',
      peerCount: null, // Exact count masked to prevent narrow cohort deduction
      peerIndustries: [],
      sharedFactors: [],
      hasRareAttributesSuppressed: false,
      message: 'Peer breakdown suppressed: cohort size is below k-anonymity threshold (k >= 3) to prevent competitor re-identification.',
    };
  }

  // Attribute-level frequency filtering (Phase 3A Hardening)
  const peersByIndustry = new Map<string, Set<string>>();
  const peersByFactor = new Map<string, Set<string>>();

  for (const r of rows) {
    if (!peersByIndustry.has(r.peerIndustry)) peersByIndustry.set(r.peerIndustry, new Set());
    peersByIndustry.get(r.peerIndustry)!.add(r.peerId);

    if (!peersByFactor.has(r.targetFactor)) peersByFactor.set(r.targetFactor, new Set());
    peersByFactor.get(r.targetFactor)!.add(r.peerId);
  }

  const qualifiedIndustries = [...peersByIndustry.entries()]
    .filter(([_, set]) => set.size >= K_ANONYMITY_THRESHOLD)
    .map(([industry]) => industry)
    .sort();

  const qualifiedFactors = [...peersByFactor.entries()]
    .filter(([_, set]) => set.size >= K_ANONYMITY_THRESHOLD)
    .map(([factor]) => factor)
    .sort();

  const hasRareAttributesSuppressed =
    qualifiedIndustries.length < peersByIndustry.size || qualifiedFactors.length < peersByFactor.size;

  return {
    status: 'unrestricted',
    suppressed: false,
    kThreshold: K_ANONYMITY_THRESHOLD,
    cohortBand: '>=3',
    peerCount: totalPeers,
    peerIndustries: qualifiedIndustries,
    sharedFactors: qualifiedFactors,
    hasRareAttributesSuppressed,
    message:
      `${totalPeers} ecosystem peer founders are navigating the same direct or propagated market shifts.` +
      (hasRareAttributesSuppressed
        ? ' Rare attributes (<3 supporting peers) were suppressed to prevent re-identification.'
        : ''),
  };
}

// ---------------------------------------------------------------------------
// Phase 4: Reality Graph Explorer (3D Normalized Payloads & Subgraphs)
// ---------------------------------------------------------------------------

export type RealityNodeType =
  | 'founder'
  | 'ambition'
  | 'assumption'
  | 'market_factor'
  | 'development'
  | 'source'
  | 'story';

export interface RealityGraphNode {
  id: string;
  type: RealityNodeType;
  label: string;
  sublabel?: string;
  shortLabel?: string;
  status?: string;
  previousStatus?: string;
  isChallenged?: boolean;
  stageIndex?: number;
  description?: string;
  evidenceTier?: string;
  isSynthetic?: boolean;
  confidence?: number;
  effect?: 'challenges' | 'supports' | 'opportunity' | string;
  changedAt?: string;
  metadata?: Record<string, unknown>;
}

export interface RealityGraphLink {
  id: string;
  source: string;
  target: string;
  relationship:
    | 'PURSUES'
    | 'DEPENDS_ON'
    | 'COVERS'
    | 'AFFECTS'
    | 'PROPAGATES_TO'
    | 'CITED_BY'
    | 'PART_OF'
    | 'TESTS'
    | 'ANCHORS';
  confidence?: number;
  transmissionWeight?: number;
  mechanism?: string;
  evidenceTier?: string;
  effect?: string;
  isDirect?: boolean;
  isPropagated?: boolean;
  /** COVERS only: "similarity" = vector match alone, a candidate; "model" = a model also named it. Absent when the edge predates the field. */
  matchedBy?: 'similarity' | 'model';
}

/** A COVERS edge written from embedding similarity alone is a suggestion, not a link the model confirmed. */
export function coverMatchedBy(source: string | null | undefined): 'similarity' | 'model' | undefined {
  if (source === 'embedding') return 'similarity';
  return source === 'llm' || source === 'embedding+llm' ? 'model' : undefined;
}

export interface GraphTimelineStage {
  id: 'before' | 'development' | 'direct_impact' | 'propagation' | 'after';
  label: string;
  sublabel: string;
  description: string;
  nodeIds: string[];
  linkIds: string[];
  activeEffects?: Record<string, string>;
}

export interface GraphDiffSummary {
  baseDate: string;
  currentDate: string;
  newLinksCount: number;
  changedNodesCount: number;
  removedNodesCount: number;
  changedAssumptions: Array<{ id: string; label: string; status: string; effect: string }>;
}

export interface RealityGraphPayload {
  nodes: RealityGraphNode[];
  links: RealityGraphLink[];
  timestamp: string;
  founderId: string;
  founderName: string;
  mode: 'my_reality' | 'event_impact';
  selectedDevelopmentId?: string;
  timeline?: GraphTimelineStage[];
  diff?: GraphDiffSummary;
}

/**
 * Normalizes and extracts the full personal Reality Graph for the authenticated founder.
 * Strictly tenant-isolated: resolves the Founder node exclusively from authenticated userId.
 */
export function getMyRealityGraph(
  userId: string,
  relateService?: RelateService
): RealityGraphPayload {
  const relate = relateService ?? getRelate();
  const founder = resolveFounderByUserId(userId, relate);

  if (!founder) {
    return {
      nodes: [],
      links: [],
      timestamp: new Date().toISOString(),
      founderId: '',
      founderName: 'Unknown',
      mode: 'my_reality',
      timeline: [],
      diff: {
        baseDate: '2026-11-21',
        currentDate: '2026-11-22',
        newLinksCount: 0,
        changedNodesCount: 0,
        removedNodesCount: 0,
        changedAssumptions: [],
      },
    };
  }

  const nodesMap = new Map<string, RealityGraphNode>();
  const linksMap = new Map<string, RealityGraphLink>();

  // 1. Founder node
  nodesMap.set(founder.id, {
    id: founder.id,
    type: 'founder',
    label: `${founder.name} (You)`,
    sublabel: founder.industry,
    isSynthetic: founder.isSynthetic,
    metadata: { industry: founder.industry },
  });

  // 2. Ambitions
  const ambRows = relate.query<{
    id: string;
    title: string;
    horizon: string;
    priority: number;
    isSynthetic: boolean;
  }>(
    `MATCH (f:Founder {id: $founderId})-[:PURSUES]->(amb:Ambition)
     RETURN amb.id AS id, amb.title AS title, amb.horizon AS horizon, amb.priority AS priority, amb.isSynthetic AS isSynthetic`,
    { founderId: founder.id }
  );

  for (const amb of ambRows) {
    nodesMap.set(amb.id, {
      id: amb.id,
      type: 'ambition',
      label: amb.title,
      sublabel: `Horizon: ${amb.horizon}`,
      isSynthetic: amb.isSynthetic,
      metadata: { horizon: amb.horizon, priority: amb.priority },
    });

    const linkId = `${founder.id}-PURSUES-${amb.id}`;
    linksMap.set(linkId, {
      id: linkId,
      source: founder.id,
      target: amb.id,
      relationship: 'PURSUES',
    });
  }

  // 3. Assumptions
  const assmRows = relate.query<{
    ambId: string;
    id: string;
    statement: string;
    status: string;
    isSynthetic: boolean;
  }>(
    `MATCH (f:Founder {id: $founderId})-[:PURSUES]->(amb:Ambition)-[:DEPENDS_ON]->(assm:Assumption)
     RETURN amb.id AS ambId, assm.id AS id, assm.statement AS statement, assm.status AS status, assm.isSynthetic AS isSynthetic`,
    { founderId: founder.id }
  );

  const baselineNodeIds = [founder.id, ...ambRows.map((a) => a.id)];
  const baselineLinkIds = [...linksMap.keys()];

  for (const assm of assmRows) {
    nodesMap.set(assm.id, {
      id: assm.id,
      type: 'assumption',
      label: assm.statement,
      status: assm.status,
      isSynthetic: assm.isSynthetic,
      metadata: { status: assm.status },
    });
    baselineNodeIds.push(assm.id);

    const depLinkId = `${assm.ambId}-DEPENDS_ON-${assm.id}`;
    linksMap.set(depLinkId, {
      id: depLinkId,
      source: assm.ambId,
      target: assm.id,
      relationship: 'DEPENDS_ON',
    });
    baselineLinkIds.push(depLinkId);

    // Visual loop anchor back to founder
    const anchorLinkId = `${assm.id}-ANCHORS-${founder.id}`;
    linksMap.set(anchorLinkId, {
      id: anchorLinkId,
      source: assm.id,
      target: founder.id,
      relationship: 'ANCHORS',
    });
    baselineLinkIds.push(anchorLinkId);
  }

  // 4. Market Factors covered by assumptions
  const mfRows = relate.query<{
    assmId: string;
    id: string;
    name: string;
    category: string;
    how: string | null;
  }>(
    `MATCH (f:Founder {id: $founderId})-[:PURSUES]->(amb:Ambition)-[:DEPENDS_ON]->(assm:Assumption)-[c:COVERS]->(mf:MarketFactor)
     RETURN assm.id AS assmId, mf.id AS id, mf.name AS name, mf.category AS category, c.source AS how`,
    { founderId: founder.id }
  );

  const coveredMfIds = [...new Set(mfRows.map((r) => r.id))];

  for (const mf of mfRows) {
    nodesMap.set(mf.id, {
      id: mf.id,
      type: 'market_factor',
      label: mf.name,
      sublabel: mf.category,
      metadata: { category: mf.category },
    });
    baselineNodeIds.push(mf.id);

    const covLinkId = `${mf.assmId}-COVERS-${mf.id}`;
    linksMap.set(covLinkId, {
      id: covLinkId,
      source: mf.assmId,
      target: mf.id,
      relationship: 'COVERS',
      matchedBy: coverMatchedBy(mf.how),
    });
    baselineLinkIds.push(covLinkId);
  }

  // 5. Direct impacts on covered Market Factors
  const directDevIds = new Set<string>();
  const directLinkIds: string[] = [];

  if (coveredMfIds.length > 0) {
    const directRows = relate.query<{
      devId: string;
      headline: string;
      publishedAt: string;
      evidenceTier: string;
      isSynthetic: boolean;
      mfId: string;
      mechanism: string;
      confidence: number;
      tier: string;
      effect: string;
    }>(
      `MATCH (dev:Development)-[aff:AFFECTS]->(mf:MarketFactor)
       WHERE mf.id IN $mfIds
       RETURN
         dev.id AS devId, dev.headline AS headline, dev.publishedAt AS publishedAt,
         dev.evidenceTier AS evidenceTier, dev.isSynthetic AS isSynthetic,
         mf.id AS mfId, aff.mechanism AS mechanism, aff.confidence AS confidence,
         aff.evidenceTier AS tier, coalesce(aff.effect, 'challenges') AS effect`,
      { mfIds: coveredMfIds }
    );

    for (const r of directRows) {
      directDevIds.add(r.devId);
      nodesMap.set(r.devId, {
        id: r.devId,
        type: 'development',
        label: r.headline,
        sublabel: r.publishedAt ? `${r.publishedAt.slice(0, 10)} • Verified` : 'Verified',
        evidenceTier: r.evidenceTier,
        isSynthetic: r.isSynthetic,
        confidence: r.confidence,
        effect: r.effect,
        changedAt: r.publishedAt,
        metadata: { mechanism: r.mechanism },
      });

      const affLinkId = `${r.devId}-AFFECTS-${r.mfId}`;
      linksMap.set(affLinkId, {
        id: affLinkId,
        source: r.devId,
        target: r.mfId,
        relationship: 'AFFECTS',
        confidence: r.confidence,
        mechanism: r.mechanism,
        evidenceTier: r.tier,
        effect: r.effect,
        isDirect: true,
      });
      directLinkIds.push(affLinkId);
    }
  }

  // 6. Propagated impacts reaching covered Market Factors (1-hop)
  const propLinkIds: string[] = [];
  if (coveredMfIds.length > 0) {
    const propRows = relate.query<{
      rootMfId: string;
      rootMfName: string;
      rootMfCategory: string;
      targetMfId: string;
      mechanism: string;
      weight: number;
      tier: string;
      devId: string;
      headline: string;
      publishedAt: string;
      evidenceTier: string;
      isSynthetic: boolean;
      directMechanism: string;
      directConfidence: number;
      directTier: string;
      directEffect: string;
    }>(
      `MATCH (rootMf:MarketFactor)-[prop:PROPAGATES_TO]->(targetMf:MarketFactor)
       WHERE targetMf.id IN $mfIds
       MATCH (dev:Development)-[aff:AFFECTS]->(rootMf)
       RETURN
         rootMf.id AS rootMfId, rootMf.name AS rootMfName, rootMf.category AS rootMfCategory,
         targetMf.id AS targetMfId, prop.mechanism AS mechanism, prop.weight AS weight, prop.evidenceTier AS tier,
         dev.id AS devId, dev.headline AS headline, dev.publishedAt AS publishedAt,
         dev.evidenceTier AS evidenceTier, dev.isSynthetic AS isSynthetic,
         aff.mechanism AS directMechanism, aff.confidence AS directConfidence,
         aff.evidenceTier AS directTier, coalesce(aff.effect, 'challenges') AS directEffect`,
      { mfIds: coveredMfIds }
    );

    for (const r of propRows) {
      directDevIds.add(r.devId);

      // Root Market Factor
      if (!nodesMap.has(r.rootMfId)) {
        nodesMap.set(r.rootMfId, {
          id: r.rootMfId,
          type: 'market_factor',
          label: r.rootMfName,
          sublabel: r.rootMfCategory,
          metadata: { category: r.rootMfCategory },
        });
      }

      // Originating Development
      if (!nodesMap.has(r.devId)) {
        nodesMap.set(r.devId, {
          id: r.devId,
          type: 'development',
          label: r.headline,
          sublabel: r.publishedAt ? `${r.publishedAt.slice(0, 10)} • Verified` : 'Verified',
          evidenceTier: r.evidenceTier,
          isSynthetic: r.isSynthetic,
          confidence: r.directConfidence,
          effect: r.directEffect,
          changedAt: r.publishedAt,
          metadata: { mechanism: r.directMechanism },
        });
      }

      // Development -[:AFFECTS]-> rootMf
      const affLinkId = `${r.devId}-AFFECTS-${r.rootMfId}`;
      if (!linksMap.has(affLinkId)) {
        linksMap.set(affLinkId, {
          id: affLinkId,
          source: r.devId,
          target: r.rootMfId,
          relationship: 'AFFECTS',
          confidence: r.directConfidence,
          mechanism: r.directMechanism,
          evidenceTier: r.directTier,
          effect: r.directEffect,
          isDirect: true,
        });
        directLinkIds.push(affLinkId);
      }

      // rootMf -[:PROPAGATES_TO]-> targetMf
      const propLinkId = `${r.rootMfId}-PROPAGATES_TO-${r.targetMfId}`;
      if (!linksMap.has(propLinkId)) {
        linksMap.set(propLinkId, {
          id: propLinkId,
          source: r.rootMfId,
          target: r.targetMfId,
          relationship: 'PROPAGATES_TO',
          transmissionWeight: r.weight,
          mechanism: r.mechanism,
          evidenceTier: r.tier,
          isPropagated: true,
        });
        propLinkIds.push(propLinkId);
      }
    }
  }

  // 7. Sources citing those developments
  const allDevIds = [...directDevIds];
  const sourceLinkIds: string[] = [];
  if (allDevIds.length > 0) {
    const srcRows = relate.query<{
      devId: string;
      id: string;
      publisher: string;
      url: string;
    }>(
      `MATCH (dev:Development)-[:CITED_BY]->(src:Source)
       WHERE dev.id IN $devIds
       RETURN dev.id AS devId, src.id AS id, src.publisher AS publisher, src.url AS url`,
      { devIds: allDevIds }
    );

    for (const s of srcRows) {
      if (!nodesMap.has(s.id)) {
        nodesMap.set(s.id, {
          id: s.id,
          type: 'source',
          label: s.publisher,
          sublabel: s.url,
          metadata: { url: s.url },
        });
      }
      const citedLinkId = `${s.devId}-CITED_BY-${s.id}`;
      linksMap.set(citedLinkId, {
        id: citedLinkId,
        source: s.devId,
        target: s.id,
        relationship: 'CITED_BY',
      });
      sourceLinkIds.push(citedLinkId);
    }
  }

  // Timeline stage reconstruction
  const allNodes = [...nodesMap.values()];
  const allLinks = [...linksMap.values()];

  const devNodeIds = allNodes.filter((n) => n.type === 'development' || n.type === 'source').map((n) => n.id);
  const rootMfNodeIds = allLinks.filter((l) => l.relationship === 'PROPAGATES_TO').map((l) => l.source);

  const stage1NodeIds = [...baselineNodeIds];
  const stage1LinkIds = [...baselineLinkIds];

  const stage2NodeIds = [...stage1NodeIds, ...devNodeIds];
  const stage2LinkIds = [...stage1LinkIds, ...sourceLinkIds];

  const stage3NodeIds = [...stage2NodeIds, ...rootMfNodeIds];
  const stage3LinkIds = [...stage2LinkIds, ...directLinkIds];

  const stage4NodeIds = allNodes.map((n) => n.id);
  const stage4LinkIds = allLinks.map((l) => l.id);

  // Derive whether any active challenging development reaches each assumption through covered or propagated factors
  const challengedByFactor = new Set<string>();
  const devEffectsOnMf = new Map<string, string>();
  for (const l of allLinks) {
    if (l.relationship === 'AFFECTS' && l.effect === 'challenges') {
      devEffectsOnMf.set(l.target, 'challenges');
      challengedByFactor.add(l.target);
    }
  }
  for (const l of allLinks) {
    if (l.relationship === 'PROPAGATES_TO' && devEffectsOnMf.has(l.source)) {
      challengedByFactor.add(l.target);
    }
  }
  const challengedAssmIds = new Set<string>();
  for (const l of allLinks) {
    if (l.relationship === 'COVERS' && challengedByFactor.has(l.target)) {
      challengedAssmIds.add(l.source);
    }
  }
  for (const n of allNodes) {
    if (n.type === 'assumption' && challengedAssmIds.has(n.id)) {
      n.previousStatus = n.status ?? 'holding';
      n.status = 'challenged';
      n.isChallenged = true;
      n.effect = 'challenges';
    }
  }

  const changedAssumptions = assmRows
    .filter((a) => challengedAssmIds.has(a.id))
    .map((a) => ({
      id: a.id,
      label: a.statement,
      status: 'challenged',
      effect: 'challenges',
    }));

  const timeline: GraphTimelineStage[] = [
    {
      id: 'before',
      label: 'Before',
      sublabel: 'Previous baseline state',
      description: 'Your ambitions and stated dependencies holding in steady state before new market developments.',
      nodeIds: stage1NodeIds,
      linkIds: stage1LinkIds,
      activeEffects: {},
    },
    {
      id: 'development',
      label: 'Development',
      sublabel: 'Event identified',
      description: 'World developments identified by verification wire and news monitors.',
      nodeIds: stage2NodeIds,
      linkIds: stage2LinkIds,
      activeEffects: {},
    },
    {
      id: 'direct_impact',
      label: 'Direct Impact',
      sublabel: 'Affects market factors',
      description: 'Immediate causal links established between developments and root market factors.',
      nodeIds: stage3NodeIds,
      linkIds: stage3LinkIds,
      activeEffects: {},
    },
    {
      id: 'propagation',
      label: 'Propagation',
      sublabel: 'Structural coupling transmission',
      description: 'Second-order consequences propagating through supply chain dependencies.',
      nodeIds: stage4NodeIds,
      linkIds: stage4LinkIds.filter((id) => !id.includes('DEPENDS_ON')),
      activeEffects: {},
    },
    {
      id: 'after',
      label: 'Assumption Changed',
      sublabel: 'Impact on your plans',
      description: 'Complete causal path reaches your stated assumptions, indicating dependencies under stress.',
      nodeIds: allNodes.map((n) => n.id),
      linkIds: allLinks.map((l) => l.id),
      activeEffects: Object.fromEntries(changedAssumptions.map((a) => [a.id, a.effect])),
    },
  ];

  const diff: GraphDiffSummary = {
    baseDate: '2026-11-21',
    currentDate: '2026-11-22',
    newLinksCount: directLinkIds.length + propLinkIds.length,
    changedNodesCount: changedAssumptions.length,
    removedNodesCount: 0,
    changedAssumptions,
  };

  return {
    nodes: allNodes,
    links: allLinks,
    timestamp: new Date().toISOString(),
    founderId: founder.id,
    founderName: founder.name,
    mode: 'my_reality',
    timeline,
    diff,
  };
}

/**
 * Normalizes text to a clean, readable short title for 3D scene display.
 */
export function toShortLabel(text: string): string {
  if (!text) return '';
  if (text.includes('Packaging Shipments')) return 'Tier-1 Foundry Suspends Packaging Shipments';
  if (text.includes('CoWoS Packaging Capacity')) return 'Semiconductor Packaging Capacity';
  if (text.includes('Hardware Controller Supply')) return 'Edge AI Semiconductor Supply';
  if (text.includes('6-week delivery lead times')) return 'Six-week Delivery Lead Time';
  if (text.includes('Warehouse Logistics Fleet') || text.includes('Robotics Autonomy')) return 'Robotics Autonomy Platform';
  if (text.includes('Lithium Cell Import Tariffs')) return 'Lithium Cell Tariffs Increased 45%';
  if (text.includes('Lithium Battery Cell Import Tariffs')) return 'Lithium Battery Import Tariffs';
  if (text.includes('battery cell import tariffs and supply chains remain stable')) return 'Battery Supply & Tariffs Stable';
  if (text.includes('Grid Congestion and Power Utility')) return 'Regional Grid Congestion Limits';
  if (text.includes('Datacenter Capacity')) return 'Cloud Datacenter Capacity';
  if (text.includes('Clinical Diagnostic AI')) return 'Clinical Diagnostic AI';
  if (text.includes('Autonomous Agent Platform')) return 'Autonomous Agent Platform';

  return text.length > 35 ? text.slice(0, 32).trim() + '...' : text;
}

/**
 * Normalizes and extracts a focused causal impact subgraph centered on a specific development.
 * Connects the development forward through root and propagated market factors to the authenticated founder's assumptions.
 */
function confidenceLabel(prefix: string, c: unknown): string {
  return typeof c === 'number' ? `${prefix} (${Math.round(c * 100)}% confidence)` : prefix;
}

export function getEventImpactGraph(
  userId: string,
  developmentId: string,
  relateService?: RelateService
): RealityGraphPayload {
  const relate = relateService ?? getRelate();
  const founder = resolveFounderByUserId(userId, relate);
  const dev = getDevelopmentById(developmentId, relate);

  if (!dev) {
    throw new Error(`Development "${developmentId}" was not found in the Reality Graph.`);
  }

  const nodesMap = new Map<string, RealityGraphNode>();
  const linksMap = new Map<string, RealityGraphLink>();
  const timeline: GraphTimelineStage[] = [];

  // 1. Originating Development Node
  const devNode: RealityGraphNode = {
    id: dev.id,
    type: 'development',
    label: dev.headline,
    shortLabel: toShortLabel(dev.headline),
    sublabel: dev.publishedAt ? `${dev.publishedAt.slice(0, 10)} • ${dev.evidenceTier}` : dev.evidenceTier,
    evidenceTier: dev.evidenceTier,
    isSynthetic: dev.isSynthetic,
    changedAt: dev.publishedAt,
    metadata: {
      publisher: dev.sourcePublisher,
      url: dev.sourceUrl,
      isSynthetic: dev.isSynthetic,
    },
  };
  nodesMap.set(dev.id, devNode);

  // Check 1: Is there a 2-hop propagated path reaching the founder's ambition?
  let propPathRow: any = null;
  if (founder) {
    const propRows = relate.query<{
      rootMfId: string;
      rootMfName: string;
      rootMfCategory: string;
      directMechanism: string;
      directConfidence: number;
      directTier: string;
      directEffect: string;
      targetMfId: string;
      targetMfName: string;
      targetMfCategory: string;
      propMechanism: string;
      propWeight: number;
      propTier: string;
      assmId: string;
      assmStatement: string;
      assmStatus: string;
      ambId: string;
      ambTitle: string;
      ambHorizon: string;
      ambPriority: number;
    }>(
      `MATCH (dev:Development {id: $devId})-[aff:AFFECTS]->(rootMf:MarketFactor)-[prop:PROPAGATES_TO]->(targetMf:MarketFactor)
       MATCH (f:Founder {id: $founderId})-[:PURSUES]->(amb:Ambition)-[:DEPENDS_ON]->(assm:Assumption)-[:COVERS]->(targetMf)
       RETURN
         rootMf.id AS rootMfId, rootMf.name AS rootMfName, rootMf.category AS rootMfCategory,
         aff.mechanism AS directMechanism, aff.confidence AS directConfidence,
         aff.evidenceTier AS directTier, coalesce(aff.effect, 'challenges') AS directEffect,
         targetMf.id AS targetMfId, targetMf.name AS targetMfName, targetMf.category AS targetMfCategory,
         prop.mechanism AS propMechanism, prop.weight AS propWeight, prop.evidenceTier AS propTier,
         assm.id AS assmId, assm.statement AS assmStatement, assm.status AS assmStatus,
         amb.id AS ambId, amb.title AS ambTitle, amb.horizon AS ambHorizon, amb.priority AS ambPriority
       LIMIT 1`,
      { devId: developmentId, founderId: founder.id }
    );
    if (propRows.length > 0) {
      propPathRow = propRows[0];
    }
  }

  // Check 2: If no propagated path to this founder, check direct-only 1-hop path
  let directPathRow: any = null;
  if (!propPathRow && founder) {
    const directRows = relate.query<{
      rootMfId: string;
      rootMfName: string;
      rootMfCategory: string;
      directMechanism: string;
      directConfidence: number;
      directTier: string;
      directEffect: string;
      assmId: string;
      assmStatement: string;
      assmStatus: string;
      ambId: string;
      ambTitle: string;
      ambHorizon: string;
      ambPriority: number;
    }>(
      `MATCH (dev:Development {id: $devId})-[aff:AFFECTS]->(rootMf:MarketFactor)
       MATCH (f:Founder {id: $founderId})-[:PURSUES]->(amb:Ambition)-[:DEPENDS_ON]->(assm:Assumption)-[:COVERS]->(rootMf)
       RETURN
         rootMf.id AS rootMfId, rootMf.name AS rootMfName, rootMf.category AS rootMfCategory,
         aff.mechanism AS directMechanism, aff.confidence AS directConfidence,
         aff.evidenceTier AS directTier, coalesce(aff.effect, 'challenges') AS directEffect,
         assm.id AS assmId, assm.statement AS assmStatement, assm.status AS assmStatus,
         amb.id AS ambId, amb.title AS ambTitle, amb.horizon AS ambHorizon, amb.priority AS ambPriority
       LIMIT 1`,
      { devId: developmentId, founderId: founder.id }
    );
    if (directRows.length > 0) {
      directPathRow = directRows[0];
    }
  }

  const changedAssumptions: Array<{ id: string; label: string; status: string; effect: string }> = [];

  if (propPathRow) {
    // 5-STAGE CAUSAL CHAIN: dev -> rootMf -> targetMf -> assm -> amb
    const r = propPathRow;

    // Node 2: Direct Market Factor
    const rootMfNode: RealityGraphNode = {
      id: r.rootMfId,
      type: 'market_factor',
      label: r.rootMfName,
      shortLabel: toShortLabel(r.rootMfName),
      sublabel: confidenceLabel('Direct impact', r.directConfidence),
      metadata: { category: r.rootMfCategory, directMechanism: r.directMechanism },
    };
    nodesMap.set(r.rootMfId, rootMfNode);

    // Link 1: dev -> rootMf
    const link1: RealityGraphLink = {
      id: `${dev.id}-AFFECTS-${r.rootMfId}`,
      source: dev.id,
      target: r.rootMfId,
      relationship: 'AFFECTS',
      confidence: r.directConfidence,
      mechanism: r.directMechanism,
      evidenceTier: r.directTier,
      effect: r.directEffect,
      isDirect: true,
    };
    linksMap.set(link1.id, link1);

    // Node 3: Propagated Market Factor
    const targetMfNode: RealityGraphNode = {
      id: r.targetMfId,
      type: 'market_factor',
      label: r.targetMfName,
      shortLabel: toShortLabel(r.targetMfName),
      sublabel: `Propagation (${Math.round(r.propWeight * 100)}%)`,
      metadata: { category: r.targetMfCategory, propMechanism: r.propMechanism },
    };
    nodesMap.set(r.targetMfId, targetMfNode);

    // Link 2: rootMf -> targetMf
    const link2: RealityGraphLink = {
      id: `${r.rootMfId}-PROPAGATES_TO-${r.targetMfId}`,
      source: r.rootMfId,
      target: r.targetMfId,
      relationship: 'PROPAGATES_TO',
      transmissionWeight: r.propWeight,
      mechanism: r.propMechanism,
      evidenceTier: r.propTier,
      isPropagated: true,
    };
    linksMap.set(link2.id, link2);

    // Node 4: Assumption
    const assmNode: RealityGraphNode = {
      id: r.assmId,
      type: 'assumption',
      label: r.assmStatement,
      shortLabel: toShortLabel(r.assmStatement),
      status: 'challenged',
      effect: 'challenges',
      sublabel: 'Challenged (Previously Holding)',
      metadata: {
        previousStatus: 'holding',
        currentStatus: 'challenged',
      },
    };
    nodesMap.set(r.assmId, assmNode);
    changedAssumptions.push({
      id: r.assmId,
      label: r.assmStatement,
      status: 'challenged',
      effect: 'challenges',
    });

    // Link 3: targetMf -> assm
    const link3: RealityGraphLink = {
      id: `${r.targetMfId}-COVERS-${r.assmId}`,
      source: r.targetMfId,
      target: r.assmId,
      relationship: 'COVERS',
      effect: 'challenges',
    };
    linksMap.set(link3.id, link3);

    // Node 5: Ambition
    const ambNode: RealityGraphNode = {
      id: r.ambId,
      type: 'ambition',
      label: r.ambTitle,
      shortLabel: toShortLabel(r.ambTitle),
      sublabel: `Horizon: ${r.ambHorizon} • Priority: High`,
      metadata: { horizon: r.ambHorizon, priority: r.ambPriority },
    };
    nodesMap.set(r.ambId, ambNode);

    // Link 4: assm -> amb
    const link4: RealityGraphLink = {
      id: `${r.assmId}-DEPENDS_ON-${r.ambId}`,
      source: r.assmId,
      target: r.ambId,
      relationship: 'DEPENDS_ON',
    };
    linksMap.set(link4.id, link4);

    // 5 Stages Timeline
    timeline.push(
      {
        id: 'development' as any,
        label: 'World Event',
        sublabel: dev.isSynthetic ? 'Synthetic demonstration' : dev.evidenceTier,
        description: dev.headline,
        nodeIds: [dev.id],
        linkIds: [],
      },
      {
        id: 'direct_impact' as any,
        label: 'Direct Impact',
        sublabel: rootMfNode.shortLabel || 'Direct factor',
        description: r.directMechanism,
        nodeIds: [dev.id, r.rootMfId],
        linkIds: [link1.id],
      },
      {
        id: 'propagation' as any,
        label: 'Propagation',
        sublabel: `${targetMfNode.shortLabel} (${Math.round(r.propWeight * 100)}% transmission)`,
        description: r.propMechanism,
        nodeIds: [dev.id, r.rootMfId, r.targetMfId],
        linkIds: [link1.id, link2.id],
      },
      {
        id: 'assumption' as any,
        label: 'Assumption Challenged',
        sublabel: assmNode.shortLabel || 'Assumption at risk',
        description: `Assumption challenged via ${targetMfNode.label}.`,
        nodeIds: [dev.id, r.rootMfId, r.targetMfId, r.assmId],
        linkIds: [link1.id, link2.id, link3.id],
        activeEffects: { [r.assmId]: 'challenges' },
      },
      {
        id: 'ambition' as any,
        label: 'Ambition Impact',
        sublabel: r.ambTitle,
        description: `Impact reaches ambition "${r.ambTitle}" through the challenged assumption.`,
        nodeIds: [dev.id, r.rootMfId, r.targetMfId, r.assmId, r.ambId],
        linkIds: [link1.id, link2.id, link3.id, link4.id],
        activeEffects: { [r.assmId]: 'challenges' },
      }
    );
  } else if (directPathRow) {
    // 4-STAGE CAUSAL CHAIN: dev -> rootMf -> assm -> amb
    const r = directPathRow;

    const rootMfNode: RealityGraphNode = {
      id: r.rootMfId,
      type: 'market_factor',
      label: r.rootMfName,
      shortLabel: toShortLabel(r.rootMfName),
      sublabel: confidenceLabel('Direct impact', r.directConfidence),
      metadata: { category: r.rootMfCategory, directMechanism: r.directMechanism },
    };
    nodesMap.set(r.rootMfId, rootMfNode);

    const link1: RealityGraphLink = {
      id: `${dev.id}-AFFECTS-${r.rootMfId}`,
      source: dev.id,
      target: r.rootMfId,
      relationship: 'AFFECTS',
      confidence: r.directConfidence,
      mechanism: r.directMechanism,
      evidenceTier: r.directTier,
      effect: r.directEffect,
      isDirect: true,
    };
    linksMap.set(link1.id, link1);

    const assmNode: RealityGraphNode = {
      id: r.assmId,
      type: 'assumption',
      label: r.assmStatement,
      shortLabel: toShortLabel(r.assmStatement),
      status: 'challenged',
      effect: 'challenges',
      sublabel: 'Challenged (Previously Holding)',
      metadata: {
        previousStatus: 'holding',
        currentStatus: 'challenged',
      },
    };
    nodesMap.set(r.assmId, assmNode);
    changedAssumptions.push({
      id: r.assmId,
      label: r.assmStatement,
      status: 'challenged',
      effect: 'challenges',
    });

    const link2: RealityGraphLink = {
      id: `${r.rootMfId}-COVERS-${r.assmId}`,
      source: r.rootMfId,
      target: r.assmId,
      relationship: 'COVERS',
      effect: 'challenges',
    };
    linksMap.set(link2.id, link2);

    const ambNode: RealityGraphNode = {
      id: r.ambId,
      type: 'ambition',
      label: r.ambTitle,
      shortLabel: toShortLabel(r.ambTitle),
      sublabel: `Horizon: ${r.ambHorizon} • Priority: High`,
      metadata: { horizon: r.ambHorizon, priority: r.ambPriority },
    };
    nodesMap.set(r.ambId, ambNode);

    const link3: RealityGraphLink = {
      id: `${r.assmId}-DEPENDS_ON-${r.ambId}`,
      source: r.assmId,
      target: r.ambId,
      relationship: 'DEPENDS_ON',
    };
    linksMap.set(link3.id, link3);

    timeline.push(
      {
        id: 'development' as any,
        label: 'World Event',
        sublabel: dev.isSynthetic ? 'Synthetic demonstration' : dev.evidenceTier,
        description: dev.headline,
        nodeIds: [dev.id],
        linkIds: [],
      },
      {
        id: 'direct_impact' as any,
        label: 'Direct Impact',
        sublabel: rootMfNode.shortLabel || 'Direct Factor',
        description: r.directMechanism,
        nodeIds: [dev.id, r.rootMfId],
        linkIds: [link1.id],
      },
      {
        id: 'assumption' as any,
        label: 'Assumption Challenged',
        sublabel: assmNode.shortLabel || 'Assumption at Risk',
        description: `Assumption challenged directly via ${rootMfNode.label}.`,
        nodeIds: [dev.id, r.rootMfId, r.assmId],
        linkIds: [link1.id, link2.id],
        activeEffects: { [r.assmId]: 'challenges' },
      },
      {
        id: 'ambition' as any,
        label: 'Ambition Impact',
        sublabel: ambNode.shortLabel || 'Ambition',
        description: `Impact reaches founder ambition "${r.ambTitle}".`,
        nodeIds: [dev.id, r.rootMfId, r.assmId, r.ambId],
        linkIds: [link1.id, link2.id, link3.id],
        activeEffects: { [r.assmId]: 'challenges' },
      }
    );
  } else {
    // 2-STAGE CAUSAL CHAIN: dev -> direct factors (path stops here because no assumption is covered)
    const directRows = relate.query<{
      mfId: string;
      mfName: string;
      mfCategory: string;
      mechanism: string;
      confidence: number;
      tier: string;
      effect: string;
    }>(
      `MATCH (dev:Development {id: $devId})-[aff:AFFECTS]->(mf:MarketFactor)
       RETURN
         mf.id AS mfId, mf.name AS mfName, mf.category AS mfCategory,
         aff.mechanism AS mechanism, aff.confidence AS confidence,
         aff.evidenceTier AS tier, coalesce(aff.effect, 'challenges') AS effect`,
      { devId: developmentId }
    );

    const linkIds: string[] = [];
    const mfIds: string[] = [];

    for (const r of directRows) {
      mfIds.push(r.mfId);
      const rootMfNode: RealityGraphNode = {
        id: r.mfId,
        type: 'market_factor',
        label: r.mfName,
        shortLabel: toShortLabel(r.mfName),
        sublabel: 'Direct Impact',
        metadata: { category: r.mfCategory, directMechanism: r.mechanism },
      };
      nodesMap.set(r.mfId, rootMfNode);

      const link: RealityGraphLink = {
        id: `${dev.id}-AFFECTS-${r.mfId}`,
        source: dev.id,
        target: r.mfId,
        relationship: 'AFFECTS',
        confidence: r.confidence,
        mechanism: r.mechanism,
        evidenceTier: r.tier,
        effect: r.effect,
        isDirect: true,
      };
      linksMap.set(link.id, link);
      linkIds.push(link.id);
    }

    timeline.push(
      {
        id: 'development' as any,
        label: 'World Event',
        sublabel: dev.isSynthetic ? 'Synthetic demonstration' : dev.evidenceTier,
        description: dev.headline,
        nodeIds: [dev.id],
        linkIds: [],
      },
      {
        id: 'direct_impact' as any,
        label: 'Direct Impact',
        sublabel: 'Direct Factor (Path Ends Here)',
        description: directRows[0]?.mechanism || 'Direct market factor affected. No matching ambition in your profile.',
        nodeIds: [dev.id, ...mfIds],
        linkIds: [...linkIds],
      }
    );
  }

  // Evidence context: Development -[:CITED_BY]-> Source and Development -[:PART_OF]-> Story (only when present)
  const ctx = relate.query<{ srcId: string | null; srcPublisher: string | null; srcUrl: string | null; srcPublishedAt: string | null; stId: string | null; stTitle: string | null }>(
    `MATCH (dev:Development {id: $devId})
     OPTIONAL MATCH (dev)-[:CITED_BY]->(src:Source)
     OPTIONAL MATCH (dev)-[:PART_OF]->(st:Story)
     RETURN src.id AS srcId, src.publisher AS srcPublisher, src.url AS srcUrl, src.publishedAt AS srcPublishedAt,
            st.id AS stId, st.title AS stTitle
     LIMIT 1`,
    { devId: developmentId }
  )[0];
  const ctxNodeIds: string[] = [];
  const ctxLinkIds: string[] = [];
  if (ctx?.srcId) {
    nodesMap.set(ctx.srcId, {
      id: ctx.srcId, type: 'source', label: ctx.srcPublisher ?? 'Source', shortLabel: ctx.srcPublisher ?? 'Source',
      sublabel: ctx.srcPublishedAt ? ctx.srcPublishedAt.slice(0, 10) : undefined,
      evidenceTier: dev.evidenceTier, isSynthetic: dev.isSynthetic, metadata: { url: ctx.srcUrl, publisher: ctx.srcPublisher },
    });
    const l: RealityGraphLink = { id: `${dev.id}-CITED_BY-${ctx.srcId}`, source: dev.id, target: ctx.srcId, relationship: 'CITED_BY', evidenceTier: dev.evidenceTier };
    linksMap.set(l.id, l);
    ctxNodeIds.push(ctx.srcId); ctxLinkIds.push(l.id);
  }
  if (ctx?.stId) {
    nodesMap.set(ctx.stId, { id: ctx.stId, type: 'story', label: ctx.stTitle ?? 'Story', shortLabel: toShortLabel(ctx.stTitle ?? 'Story'), isSynthetic: dev.isSynthetic });
    const l: RealityGraphLink = { id: `${dev.id}-PART_OF-${ctx.stId}`, source: dev.id, target: ctx.stId, relationship: 'PART_OF' };
    linksMap.set(l.id, l);
    ctxNodeIds.push(ctx.stId); ctxLinkIds.push(l.id);
  }
  for (const stage of timeline) {
    stage.nodeIds = [...new Set([...stage.nodeIds, ...ctxNodeIds])];
    stage.linkIds = [...new Set([...stage.linkIds, ...ctxLinkIds])];
  }

  const allNodes = [...nodesMap.values()];
  const allLinks = [...linksMap.values()];

  const diff: GraphDiffSummary = {
    baseDate: '2026-11-21',
    currentDate: '2026-11-22',
    newLinksCount: allLinks.length,
    changedNodesCount: changedAssumptions.length,
    removedNodesCount: 0,
    changedAssumptions,
  };

  return {
    nodes: allNodes,
    links: allLinks,
    timestamp: new Date().toISOString(),
    founderId: founder ? founder.id : '',
    founderName: founder ? founder.name : 'Unknown',
    mode: 'event_impact',
    selectedDevelopmentId: dev.id,
    timeline,
    diff,
  };
}

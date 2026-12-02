import { RelateService, getRelate } from '../../src/lib/relate';
import { ensureGraphSchema } from '../../src/services/graphRetrieval';
import type { EvidenceTier } from '../../src/services/realityGraph';

/** Authored test fixture: a small invented graph (founders, factors, events) for tests of the graph queries. Never loaded outside tests. */
export interface FixtureSummary {
  founders: number;
  ambitions: number;
  assumptions: number;
  marketFactors: number;
  developments: number;
  stories: number;
  sources: number;
  relationships: number;
}

export interface FixtureFounder {
  id: string;
  ownerUserId: string; // Canonical application user ownership mapping
  name: string;
  industry: string;
  ambition: {
    id: string;
    title: string;
    horizon: string;
    priority: number;
    assumptions: Array<{
      id: string;
      statement: string;
      status: 'holding' | 'watch' | 'challenged';
      coveredFactorIds: string[];
    }>;
  };
}

export interface FixtureFactor {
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

export interface FixtureEvent {
  story: {
    id: string;
    title: string;
    category: string;
  };
  source: {
    id: string;
    publisher: string;
    url: string;
    publishedAt: string;
  };
  development: {
    id: string;
    headline: string;
    publishedAt: string;
    evidenceTier: EvidenceTier;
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
 * 5 distinct founder profiles with explicit user ownership
 * 1. Healthcare AI Founder (depends on data governance + inference compute cost)
 * 2. Enterprise AI SaaS Founder (depends on inference compute cost + cloud infra capacity)
 * 3. Industrial Robotics Founder (depends on edge semiconductor hardware supply + battery tariffs)
 * 4. FinTech Autonomous Trading AI Founder (depends on inference compute cost + cloud infra capacity)
 * 5. Autonomous Legal Tech AI Founder (depends on inference compute cost + cloud infra capacity)
 *
 */
export const FIXTURE_FOUNDERS: FixtureFounder[] = [
  {
    id: 'founder_fx_healthcare_01',
    ownerUserId: 'user_fx_healthcare_01',
    name: 'Dr. Meera Rao',
    industry: 'Healthcare AI & Clinical Diagnostics',
    ambition: {
      id: 'amb_fx_healthcare_01',
      title: 'Deploy Clinical Diagnostic AI across 200 Hospital Networks',
      horizon: '24m',
      priority: 1,
      assumptions: [
        {
          id: 'assm_fx_health_data',
          statement: 'Hospital cloud data governance policies allow secure federated inference APIs',
          status: 'holding',
          coveredFactorIds: ['mf_healthcare_data_governance'],
        },
        {
          id: 'assm_fx_health_compute',
          statement: 'High-throughput medical imaging inference costs stay under $0.05 per scan',
          status: 'holding',
          coveredFactorIds: ['mf_inference_compute_cost'],
        },
      ],
    },
  },
  {
    id: 'founder_fx_saas_02',
    ownerUserId: 'user_fx_saas_02',
    name: 'Alex Chen',
    industry: 'Enterprise AI SaaS & Workflow Automation',
    ambition: {
      id: 'amb_fx_saas_02',
      title: 'Scale Enterprise Autonomous Agent Platform to 500k Active Workflows',
      horizon: '12m',
      priority: 1,
      assumptions: [
        {
          id: 'assm_fx_saas_tokens',
          statement: 'Large-model token inference costs drop by at least 30% annually',
          status: 'holding',
          coveredFactorIds: ['mf_inference_compute_cost'],
        },
        {
          id: 'assm_fx_saas_infra',
          statement: 'Hyperscaler cloud infrastructure capacity remains unconstrained with sub-50ms latency',
          status: 'holding',
          coveredFactorIds: ['mf_cloud_infra_capacity'],
        },
      ],
    },
  },
  {
    id: 'founder_fx_robotics_03',
    ownerUserId: 'user_fx_robotics_03',
    name: 'Vikram Patel',
    industry: 'Industrial Robotics & Autonomous Logistics',
    ambition: {
      id: 'amb_fx_robotics_03',
      title: 'Commercialize Autonomous Warehouse Logistics Fleet to 100 Fulfillment Centers',
      horizon: '18m',
      priority: 2,
      assumptions: [
        {
          id: 'assm_fx_robotics_chips',
          statement: 'Edge AI accelerator chips maintain predictable 6-week delivery lead times',
          status: 'holding',
          coveredFactorIds: ['mf_semiconductor_edge_supply'],
        },
        {
          id: 'assm_fx_robotics_battery',
          statement: 'Lithium battery cell import tariffs and supply chains remain stable',
          status: 'holding',
          coveredFactorIds: ['mf_battery_import_tariff'],
        },
      ],
    },
  },
  {
    id: 'founder_fx_fintech_04',
    ownerUserId: 'user_fx_fintech_04',
    name: 'Siddharth Varma',
    industry: 'Enterprise AI SaaS & Workflow Automation',
    ambition: {
      id: 'amb_fx_fintech_04',
      title: 'Deploy Ultra-Low-Latency Autonomous Hedging Across 12 Exchanges',
      horizon: '12m',
      priority: 1,
      assumptions: [
        {
          id: 'assm_fx_fintech_compute',
          statement: 'Sub-millisecond inference hosting costs remain predictable under burst volume',
          status: 'holding',
          coveredFactorIds: ['mf_inference_compute_cost'],
        },
      ],
    },
  },
  {
    id: 'founder_fx_legal_05',
    ownerUserId: 'user_fx_legal_05',
    name: 'Sarah Jenkins',
    industry: 'Enterprise AI SaaS & Workflow Automation',
    ambition: {
      id: 'amb_fx_legal_05',
      title: 'Automate Global Regulatory Cross-Jurisdiction Briefs for 50 Enterprise Legal Teams',
      horizon: '18m',
      priority: 1,
      assumptions: [
        {
          id: 'assm_fx_legal_compute',
          statement: 'Long-context reasoning inference pricing permits sustained continuous legal analysis',
          status: 'holding',
          coveredFactorIds: ['mf_inference_compute_cost'],
        },
      ],
    },
  },
];

export const FIXTURE_MARKET_FACTORS: FixtureFactor[] = [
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
export const FIXTURE_EVENT: FixtureEvent = {
  story: {
    id: 'story_fx_semiconductor_packaging',
    title: 'Global Advanced Semiconductor Packaging & Substrate Constraints',
    category: 'technology',
  },
  source: {
    id: 'src_fx_verification_wire',
    publisher: 'Global Technology Verification Wire (Test Fixture)',
    url: 'https://fixture.example/provenance/semiconductor-packaging-alert',
    publishedAt: '2026-11-22T08:00:00Z',
  },
  development: {
    id: 'dev_fx_foundry_packaging_halt',
    headline: '[TEST FIXTURE] Tier-1 Foundry Suspends Next-Gen Packaging Shipments Due to Substrate Defect',
    publishedAt: '2026-11-22T09:30:00Z',
    evidenceTier: 'test_fixture',
    affects: [
      {
        marketFactorId: 'mf_advanced_packaging_foundry',
        mechanism: 'Immediate 4-month allocation freeze on high-density packaging and specialized carrier substrates',
        confidence: 0.94,
        evidenceTier: 'test_fixture',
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
export const FIXTURE_BATTERY_EVENT: FixtureEvent = {
  story: {
    id: 'story_fx_battery_tariff',
    title: 'Global Clean Energy & Battery Raw Material Trade Restrictions',
    category: 'trade_policy',
  },
  source: {
    id: 'src_fx_trade_bulletin',
    publisher: 'International Trade Regulatory Monitor (Test Fixture)',
    url: 'https://fixture.example/provenance/battery-tariff-alert',
    publishedAt: '2026-11-22T10:00:00Z',
  },
  development: {
    id: 'dev_fx_battery_tariff_spike',
    headline: '[TEST FIXTURE] Specialized Lithium Cell Import Tariffs Increased by 45%',
    publishedAt: '2026-11-22T10:15:00Z',
    evidenceTier: 'test_fixture',
    affects: [
      {
        marketFactorId: 'mf_battery_import_tariff',
        mechanism: 'Emergency customs tariff enacted on imported industrial prism battery packs',
        confidence: 0.96,
        evidenceTier: 'test_fixture',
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
export const FIXTURE_SOURCELESS_EVENT = {
  story: {
    id: 'story_fx_cloud_grid',
    title: 'Regional Datacenter Grid Upgrades',
    category: 'infrastructure',
  },
  development: {
    id: 'dev_fx_cloud_grid_expansion',
    headline: '[TEST FIXTURE] Regional Power Utility Approves Dedicated Hyperscaler Substation',
    publishedAt: '2026-11-22T11:00:00Z',
    evidenceTier: 'test_fixture' as EvidenceTier,
    affects: [
      {
        marketFactorId: 'mf_cloud_infra_capacity',
        mechanism: 'Direct power allocation increases available server cluster slots',
        confidence: 0.91,
        evidenceTier: 'test_fixture' as EvidenceTier,
        effect: 'supports',
      },
    ],
  },
};

/**
 * Idempotently seeds the Reality Graph using parameterized Cypher MERGE queries.
 * Safe to execute repeatedly without duplicating nodes or relationships.
 */
export async function seedGraphFixture(relateService?: RelateService): Promise<FixtureSummary> {
  const relate = relateService ?? getRelate();
  ensureGraphSchema(relate);

  // 1. Seed Market Factors & Propagations
  for (const factor of FIXTURE_MARKET_FACTORS) {
    relate.executeWrite(
      `MERGE (m:MarketFactor {id: $id})
       ON CREATE SET m.name = $name, m.category = $category
       ON MATCH SET m.name = $name, m.category = $category`,
      { id: factor.id, name: factor.name, category: factor.category }
    );
  }

  for (const factor of FIXTURE_MARKET_FACTORS) {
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
  for (const f of FIXTURE_FOUNDERS) {
    relate.executeWrite(
      `MERGE (founder:Founder {id: $id})
       ON CREATE SET founder.ownerUserId = $ownerUserId, founder.name = $name, founder.industry = $industry
       ON MATCH SET founder.ownerUserId = $ownerUserId, founder.name = $name, founder.industry = $industry`,
      {
        id: f.id,
        ownerUserId: f.ownerUserId,
        name: f.name,
        industry: f.industry,
      }
    );

    relate.executeWrite(
      `MATCH (founder:Founder {id: $founderId})
       MERGE (amb:Ambition {id: $id})
       ON CREATE SET amb.title = $title, amb.horizon = $horizon, amb.priority = $priority
       ON MATCH SET amb.title = $title, amb.horizon = $horizon, amb.priority = $priority
       MERGE (founder)-[:PURSUES]->(amb)`,
      {
        founderId: f.id,
        id: f.ambition.id,
        title: f.ambition.title,
        horizon: f.ambition.horizon,
        priority: f.ambition.priority,
      }
    );

    for (const a of f.ambition.assumptions) {
      relate.executeWrite(
        `MATCH (amb:Ambition {id: $ambitionId})
         MERGE (assm:Assumption {id: $id})
         ON CREATE SET assm.statement = $statement, assm.status = $status
         ON MATCH SET assm.statement = $statement, assm.status = $status
         MERGE (amb)-[:DEPENDS_ON]->(assm)`,
        {
          ambitionId: f.ambition.id,
          id: a.id,
          statement: a.statement,
          status: a.status,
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
  const events = [FIXTURE_EVENT, FIXTURE_BATTERY_EVENT];

  for (const ev of events) {
    relate.executeWrite(
      `MERGE (st:Story {id: $id})
       ON CREATE SET st.title = $title, st.category = $category
       ON MATCH SET st.title = $title, st.category = $category`,
      {
        id: ev.story.id,
        title: ev.story.title,
        category: ev.story.category,
      }
    );

    relate.executeWrite(
      `MERGE (src:Source {id: $id})
       ON CREATE SET src.publisher = $publisher, src.url = $url, src.publishedAt = $publishedAt
       ON MATCH SET src.publisher = $publisher, src.url = $url, src.publishedAt = $publishedAt`,
      {
        id: ev.source.id,
        publisher: ev.source.publisher,
        url: ev.source.url,
        publishedAt: ev.source.publishedAt,
      }
    );

    relate.executeWrite(
      `MATCH (st:Story {id: $storyId})
       MATCH (src:Source {id: $sourceId})
       MERGE (dev:Development {id: $id})
       ON CREATE SET dev.headline = $headline, dev.publishedAt = $publishedAt, dev.evidenceTier = $evidenceTier
       ON MATCH SET dev.headline = $headline, dev.publishedAt = $publishedAt, dev.evidenceTier = $evidenceTier
       MERGE (dev)-[:PART_OF]->(st)
       MERGE (dev)-[:CITED_BY]->(src)`,
      {
        storyId: ev.story.id,
        sourceId: ev.source.id,
        id: ev.development.id,
        headline: ev.development.headline,
        publishedAt: ev.development.publishedAt,
        evidenceTier: ev.development.evidenceTier,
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
     ON CREATE SET st.title = $title, st.category = $category
     ON MATCH SET st.title = $title, st.category = $category`,
    {
      id: FIXTURE_SOURCELESS_EVENT.story.id,
      title: FIXTURE_SOURCELESS_EVENT.story.title,
      category: FIXTURE_SOURCELESS_EVENT.story.category,
    }
  );

  relate.executeWrite(
    `MATCH (st:Story {id: $storyId})
     MERGE (dev:Development {id: $id})
     ON CREATE SET dev.headline = $headline, dev.publishedAt = $publishedAt, dev.evidenceTier = $evidenceTier
     ON MATCH SET dev.headline = $headline, dev.publishedAt = $publishedAt, dev.evidenceTier = $evidenceTier
     MERGE (dev)-[:PART_OF]->(st)`,
    {
      storyId: FIXTURE_SOURCELESS_EVENT.story.id,
      id: FIXTURE_SOURCELESS_EVENT.development.id,
      headline: FIXTURE_SOURCELESS_EVENT.development.headline,
      publishedAt: FIXTURE_SOURCELESS_EVENT.development.publishedAt,
      evidenceTier: FIXTURE_SOURCELESS_EVENT.development.evidenceTier,
    }
  );

  for (const aff of FIXTURE_SOURCELESS_EVENT.development.affects) {
    relate.executeWrite(
      `MATCH (dev:Development {id: $devId})
       MATCH (mf:MarketFactor {id: $mfId})
       MERGE (dev)-[r:AFFECTS]->(mf)
       ON CREATE SET r.mechanism = $mechanism, r.confidence = $confidence, r.evidenceTier = $evidenceTier, r.effect = $effect
       ON MATCH SET r.mechanism = $mechanism, r.confidence = $confidence, r.evidenceTier = $evidenceTier, r.effect = $effect`,
      {
        devId: FIXTURE_SOURCELESS_EVENT.development.id,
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

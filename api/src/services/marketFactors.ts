import type { RelateService } from '../lib/relate';

/**
 * A curated cross-sector layer of market factors, so the multi-hop path works for real plans and not only for one sector:
 *
 *   Development ~similar~> MarketFactor -PROPAGATES_TO*0..2-> MarketFactor <-COVERS- Assumption <-DEPENDS_ON- Ambition
 *
 * What is data and what is judgment, stated plainly: the factors, their propagation edges and every weight below are OUR curated
 * judgments about how one condition tends to move another (tier `inferred_consequence`); they are not learned from data. The links
 * from a real development to a factor and from a real assumption to a factor are computed from embeddings at runtime.
 */

export interface GeneralFactor {
  id: string;
  name: string;
  category: string;
  propagatesTo?: Array<{ target: string; mechanism: string; weight: number }>;
}

export const GENERAL_FACTORS: GeneralFactor[] = [
  { id: 'mf_trade_tariffs', name: 'Import Duties, Tariffs & Customs Rules', category: 'trade_policy',
    propagatesTo: [{ target: 'mf_component_prices', mechanism: 'Duties raise the landed cost of imported components and materials', weight: 0.85 }] },
  { id: 'mf_supply_chain', name: 'Shipping, Logistics & Supply Chain Disruption', category: 'logistics',
    propagatesTo: [{ target: 'mf_component_prices', mechanism: 'Delays and freight spikes push up component prices and lead times', weight: 0.8 }] },
  { id: 'mf_currency_inflation', name: 'Currency Movements & Inflation', category: 'macro',
    propagatesTo: [{ target: 'mf_component_prices', mechanism: 'A weaker local currency makes imported inputs more expensive', weight: 0.7 }, { target: 'mf_financing_cost', mechanism: 'Inflation pressure tends to raise interest rates', weight: 0.6 }] },
  { id: 'mf_component_prices', name: 'Component & Raw-Material Prices (modules, chips, metals)', category: 'input_costs',
    propagatesTo: [{ target: 'mf_customer_demand', mechanism: 'Higher input prices raise what customers must pay and reduce what they will buy', weight: 0.6 }] },
  { id: 'mf_energy_grid_policy', name: 'Electricity Tariffs, Grid Access & Net-Metering Rules', category: 'energy_policy',
    propagatesTo: [{ target: 'mf_customer_demand', mechanism: 'Charges or limits on selling power back lengthen customer payback and weaken demand', weight: 0.7 }] },
  { id: 'mf_clean_energy_incentives', name: 'Clean-Energy Subsidies & Incentive Schemes', category: 'incentives',
    propagatesTo: [{ target: 'mf_customer_demand', mechanism: 'Subsidies cut the upfront cost customers face and lift demand', weight: 0.75 }] },
  { id: 'mf_financing_cost', name: 'Interest Rates & Access to Credit or Funding', category: 'finance',
    propagatesTo: [{ target: 'mf_customer_demand', mechanism: 'Costlier credit slows purchases that customers finance', weight: 0.6 }] },
  { id: 'mf_customer_demand', name: 'Customer Demand & Willingness to Pay', category: 'demand' },
  { id: 'mf_competition', name: 'Competitor Entry, Pricing & Market Consolidation', category: 'competition',
    propagatesTo: [{ target: 'mf_customer_demand', mechanism: 'Aggressive pricing or consolidation shifts customers and margins', weight: 0.5 }] },
  { id: 'mf_sector_regulation', name: 'Sector Regulation, Licensing & Compliance Requirements', category: 'regulation' },
  { id: 'mf_ai_tooling', name: 'AI Tooling & Workflow Automation Capability', category: 'technology',
    propagatesTo: [{ target: 'mf_hiring_market', mechanism: 'Capable automation changes which roles and skills employers hire for', weight: 0.7 }] },
  { id: 'mf_hiring_market', name: 'Hiring Market, Skills Demand & Wages', category: 'labour' },
];

/**
 * Deeper chains between factors that already exist in the store (the AI-compute and finance factors are seeded elsewhere), so a shock can
 * travel three hops to a factor a plan actually covers. Same standing as the weights above: our curated judgments (tier inferred_consequence).
 */
export const DEEPER_EDGES: Array<{ source: string; target: string; mechanism: string; weight: number }> = [
  { source: 'mf_inference_compute_cost', target: 'mf_ai_tooling', mechanism: 'Cheaper inference makes automating a workflow economical, so more of them are automated', weight: 0.75 },
  { source: 'mf_cloud_infra_capacity', target: 'mf_inference_compute_cost', mechanism: 'Scarce data-centre capacity raises what inference costs', weight: 0.6 },
  { source: 'mf_semiconductor_edge_supply', target: 'mf_inference_compute_cost', mechanism: 'Tight accelerator supply raises the price of compute', weight: 0.7 },
];

/** Idempotent: adds or refreshes the factors and their propagation edges. Vectors are added separately (embedMissingNodes). */
export function seedGeneralFactors(relate: RelateService): number {
  for (const f of GENERAL_FACTORS) {
    relate.executeWrite(`MERGE (m:MarketFactor {id: $id}) SET m.name = $name, m.category = $category`, { id: f.id, name: f.name, category: f.category });
  }
  for (const f of GENERAL_FACTORS) {
    for (const p of f.propagatesTo ?? []) {
      relate.executeWrite(
        `MATCH (s:MarketFactor {id: $s}), (t:MarketFactor {id: $t})
         MERGE (s)-[r:PROPAGATES_TO]->(t)
         SET r.mechanism = $mechanism, r.weight = $weight, r.evidenceTier = 'inferred_consequence'`,
        { s: f.id, t: p.target, mechanism: p.mechanism, weight: p.weight }
      );
    }
  }
  for (const e of DEEPER_EDGES) {
    relate.executeWrite(
      `MATCH (s:MarketFactor {id: $s}), (t:MarketFactor {id: $t})
       MERGE (s)-[r:PROPAGATES_TO]->(t)
       SET r.mechanism = $mechanism, r.weight = $weight, r.evidenceTier = 'inferred_consequence'`,
      { s: e.source, t: e.target, mechanism: e.mechanism, weight: e.weight }
    );
  }
  return GENERAL_FACTORS.length;
}

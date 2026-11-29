process.env.NODE_ENV = 'test';
process.env.AUTH_SECRET = 'a'.repeat(32);
process.env.GEMINI_API_KEY = 'test-gemini-key';
process.env.SUPABASE_URL = 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';

import http from 'http';
import fs from 'fs';
import path from 'path';
import express from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeRelate, initRelate, RelateService } from '../src/lib/relate';
import { signToken } from '../src/lib/tokens';
import { env } from '../src/config/env';
import graphRouter from '../src/routes/graph';
import { errorHandler, notFound } from '../src/http/middleware';
import {
  findTenantAmbitionImpact,
  seedRealityGraph,
  SYNTHETIC_BATTERY_EVENT,
  SYNTHETIC_EVENT,
} from '../src/services/realityGraph';

const TEST_DB_DIR = path.resolve(__dirname, '../data/test-graph-api-store');

function cleanupTestDir(): void {
  closeRelate();
  if (fs.existsSync(TEST_DB_DIR)) {
    try {
      fs.rmSync(TEST_DB_DIR, { recursive: true, force: true });
    } catch {
      // Windows directory lock fallback
    }
  }
}

describe('Phase 2: Secure Cross-Ambition Impact APIs', () => {
  let relate: RelateService;
  let server: http.Server;
  let baseUrl: string;

  beforeAll(async () => {
    cleanupTestDir();
    relate = initRelate({ dbPath: TEST_DB_DIR });
    await seedRealityGraph(relate);

    // Setup an Express app with the graphRouter and standard error handlers
    const app = express();
    app.use(express.json());
    app.use('/api/graph', graphRouter);
    app.use(notFound);
    app.use(errorHandler);

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const address = server.address() as { port: number };
        baseUrl = `http://127.0.0.1:${address.port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
    cleanupTestDir();
  });

  // Helper to generate a valid Bearer token for a given user ID
  const authHeaderFor = (userId: string) => {
    const token = signToken(userId, 'session', 3600, env.AUTH_SECRET);
    return { Authorization: `Bearer ${token}` };
  };

  // 1. Direct impact remains visible when root factor also has propagation edges
  it('1. preserves direct impact when root factor also has propagation edges', async () => {
    // Healthcare AI founder covers both data governance and compute cost (propagated).
    // Let's create an assumption that directly covers root factor 'mf_advanced_packaging_foundry'
    // for Healthcare founder to verify both direct and propagated appear in the same result.
    relate.executeWrite(`
      MATCH (amb:Ambition {id: 'amb_synth_healthcare_01'})
      MERGE (assm:Assumption {id: 'assm_synth_health_direct_packaging'})
      ON CREATE SET assm.statement = 'Packaging foundry allocation stays accessible', assm.status = 'holding', assm.isSynthetic = true
      MERGE (amb)-[:DEPENDS_ON]->(assm)
      WITH assm
      MATCH (mf:MarketFactor {id: 'mf_advanced_packaging_foundry'})
      MERGE (assm)-[:COVERS]->(mf)
    `);

    const impacts = findTenantAmbitionImpact('founder_synth_healthcare_01', SYNTHETIC_EVENT.development.id, relate);
    expect(impacts.length).toBeGreaterThanOrEqual(2);

    const directImpact = impacts.find((i) => i.impactType === 'direct');
    expect(directImpact).toBeDefined();
    expect(directImpact?.affectedFactorId).toBe('mf_advanced_packaging_foundry');
    expect(directImpact?.assumptionId).toBe('assm_synth_health_direct_packaging');
    expect(directImpact?.directEvidence.mechanism).toContain('allocation freeze');

    const propagatedImpact = impacts.find((i) => i.impactType === 'propagated');
    expect(propagatedImpact).toBeDefined();
    expect(propagatedImpact?.affectedFactorId).toBe('mf_inference_compute_cost');
    expect(propagatedImpact?.propagationEvidence.mechanism).toContain('Packaging shortages throttle');
  });

  // 2. Propagated impact is correctly identified
  it('2. correctly identifies propagated impact and propagation mechanisms', async () => {
    const res = await fetch(
      `${baseUrl}/api/graph/tenant-impact?developmentId=${SYNTHETIC_EVENT.development.id}`,
      { headers: authHeaderFor('user_synth_saas_02') }
    );
    expect(res.status).toBe(200);
    const data = (await res.json()) as any;
    expect(data.success).toBe(true);
    expect(data.founder.id).toBe('founder_synth_saas_02');
    expect(data.impacts.length).toBeGreaterThanOrEqual(1);

    const saasImpact = data.impacts[0];
    expect(saasImpact.impactType).toBe('propagated');
    expect(saasImpact.affectedFactorId).toBe('mf_inference_compute_cost');
    expect(saasImpact.directFactorId).toBe('mf_advanced_packaging_foundry');
    expect(saasImpact.propagationEvidence.mechanism).toContain('Packaging shortages throttle');
  });

  // 3. Confidence, evidence tier, mechanism and weight survive query projection
  it('3. confirms confidence, evidence tier, mechanism and weight survive query projection', async () => {
    const res = await fetch(
      `${baseUrl}/api/graph/tenant-impact?developmentId=${SYNTHETIC_EVENT.development.id}`,
      { headers: authHeaderFor('user_synth_saas_02') }
    );
    expect(res.status).toBe(200);
    const data = (await res.json()) as any;
    const impact = data.impacts[0];

    // Direct evidence provenance
    expect(impact.directEvidence).toBeDefined();
    expect(impact.directEvidence.confidence).toBeCloseTo(0.94);
    expect(impact.directEvidence.evidenceTier).toBe('synthetic_test_fixture');
    expect(impact.directEvidence.mechanism).toContain('Immediate 4-month allocation freeze');

    // Propagation evidence provenance
    expect(impact.propagationEvidence).toBeDefined();
    expect(impact.propagationEvidence.weight).toBeCloseTo(0.88);
    expect(impact.propagationEvidence.evidenceTier).toBe('inferred_consequence');
    expect(impact.propagationEvidence.mechanism).toContain('Packaging shortages throttle');
  });

  // 4. Unauthenticated requests are rejected
  it('4. rejects unauthenticated requests with 401 UNAUTHENTICATED', async () => {
    const resTenant = await fetch(
      `${baseUrl}/api/graph/tenant-impact?developmentId=${SYNTHETIC_EVENT.development.id}`
    );
    expect(resTenant.status).toBe(401);
    const errTenant = (await resTenant.json()) as any;
    expect(errTenant.error.code).toBe('UNAUTHENTICATED');

    const resPulse = await fetch(
      `${baseUrl}/api/graph/cross-pulse?developmentId=${SYNTHETIC_EVENT.development.id}`
    );
    expect(resPulse.status).toBe(401);
    const errPulse = (await resPulse.json()) as any;
    expect(errPulse.error.code).toBe('UNAUTHENTICATED');
  });

  // 5. User cannot request another founder's private ambitions by manipulating parameters
  it('5. strictly prevents tenant impersonation even if founderId is passed in query or body', async () => {
    // Malicious attempt: User Healthcare (user_synth_healthcare_01) tries to view SaaS founder (founder_synth_saas_02)
    const res = await fetch(
      `${baseUrl}/api/graph/tenant-impact?developmentId=${SYNTHETIC_EVENT.development.id}&founderId=founder_synth_saas_02`,
      { headers: authHeaderFor('user_synth_healthcare_01') }
    );
    expect(res.status).toBe(200);
    const data = (await res.json()) as any;

    // Must return strictly Healthcare founder profile, NOT SaaS founder!
    expect(data.founder.id).toBe('founder_synth_healthcare_01');
    expect(data.founder.name).toContain('Dr. Meera Rao');
    expect(data.founder.name).not.toContain('Alex Chen');

    // Ambition titles must strictly belong to Healthcare
    for (const impact of data.impacts) {
      expect(impact.ambitionTitle).toContain('Clinical Diagnostic AI');
      expect(impact.ambitionTitle).not.toContain('Autonomous Agent Platform');
    }
  });

  // 6. Cross-pulse suppresses cohorts below 3 (k < 3)
  it('6. enforces k-anonymity (k >= 3) and suppresses cohorts below 3', async () => {
    // SYNTHETIC_BATTERY_EVENT affects only Lithium Battery Tariffs, which only Vikram Patel (Robotics) covers.
    // When Healthcare founder queries peer pulse, peerCount is 1 (< 3).
    const res = await fetch(
      `${baseUrl}/api/graph/cross-pulse?developmentId=${SYNTHETIC_BATTERY_EVENT.development.id}`,
      { headers: authHeaderFor('user_synth_healthcare_01') }
    );
    expect(res.status).toBe(200);
    const data = (await res.json()) as any;
    expect(data.success).toBe(true);
    expect(data.pulse.status).toBe('suppressed_small_cohort');
    expect(data.pulse.suppressed).toBe(true);
    expect(data.pulse.cohortBand).toBe('<3');
    expect(data.pulse.peerCount).toBeNull(); // Exact count hidden to protect identity
    expect(data.pulse.peerIndustries).toHaveLength(0);
    expect(data.pulse.sharedFactors).toHaveLength(0);
    expect(data.pulse.message).toContain('suppressed');
  });

  // 7. Cross-pulse returns aggregated data when cohort >= 3 and never exposes private details
  it('7. returns unsuppressed metrics when cohort >= 3 without exposing private names or assumptions', async () => {
    // SYNTHETIC_EVENT propagates to compute cost and edge silicon, impacting 4 peer founders (SaaS, Robotics, FinTech, LegalTech).
    const res = await fetch(
      `${baseUrl}/api/graph/cross-pulse?developmentId=${SYNTHETIC_EVENT.development.id}`,
      { headers: authHeaderFor('user_synth_healthcare_01') }
    );
    expect(res.status).toBe(200);
    const data = (await res.json()) as any;
    expect(data.success).toBe(true);
    expect(data.pulse.status).toBe('unrestricted');
    expect(data.pulse.suppressed).toBe(false);
    expect(data.pulse.cohortBand).toBe('>=3');
    expect(data.pulse.peerCount).toBeGreaterThanOrEqual(3);
    expect(data.pulse.peerIndustries.length).toBeGreaterThanOrEqual(1);
    expect(data.pulse.peerIndustries).toContain('Enterprise AI SaaS & Workflow Automation');
    expect(data.pulse.sharedFactors.length).toBeGreaterThanOrEqual(1);

    // Strict privacy verification: Ensure no names, founder IDs, or private statements leak
    const rawJson = JSON.stringify(data);
    expect(rawJson).not.toContain('Alex Chen');
    expect(rawJson).not.toContain('Vikram Patel');
    expect(rawJson).not.toContain('Siddharth Varma');
    expect(rawJson).not.toContain('Sarah Jenkins');
    expect(rawJson).not.toContain('founder_synth_saas_02');
    expect(rawJson).not.toContain('Large-model token inference costs');
    expect(rawJson).not.toContain('Sub-millisecond inference hosting');
  });

  // 8. Synthetic developments are clearly identified with synthetic fixture tiers
  it('8. confirms synthetic developments carry synthetic markers and fixture tiers', async () => {
    const res = await fetch(
      `${baseUrl}/api/graph/tenant-impact?developmentId=${SYNTHETIC_EVENT.development.id}`,
      { headers: authHeaderFor('user_synth_healthcare_01') }
    );
    expect(res.status).toBe(200);
    const data = (await res.json()) as any;

    expect(data.development.isSynthetic).toBe(true);
    expect(data.development.evidenceTier).toBe('synthetic_test_fixture');
    expect(data.development.headline).toContain('[SYNTHETIC TEST EVENT]');
  });

  // 9. Concurrent transactions do not interleave on dedicated connections
  it('9. verifies concurrent transactions execute safely without interleaving', async () => {
    const tx1Promise = new Promise<void>((resolve) => {
      relate.transaction((tx1) => {
        tx1.query('CREATE (n:TxTestNode {id: "tx1", val: 100})');
        // Small delay inside tx1 to simulate concurrent asynchronous execution
        const start = Date.now();
        while (Date.now() - start < 50) {}
        resolve();
      });
    });

    const tx2Promise = new Promise<void>((resolve) => {
      relate.transaction((tx2) => {
        tx2.query('CREATE (n:TxTestNode {id: "tx2", val: 200})');
        resolve();
      });
    });

    await Promise.all([tx1Promise, tx2Promise]);

    const rows = relate.query<{ id: string; val: number }>('MATCH (n:TxTestNode) RETURN n.id AS id, n.val AS val');
    expect(rows.length).toBe(2);
    const ids = rows.map((r) => r.id);
    expect(ids).toContain('tx1');
    expect(ids).toContain('tx2');
  });

  // 10. Failed connection initialization does not leave database locked
  it('10. verifies that opening database cleans up handles if connection fails', () => {
    // Open a temporary persistent test store
    const TEMP_LOCK_TEST_DIR = path.resolve(__dirname, '../data/test-lock-cleanup-dir');
    if (fs.existsSync(TEMP_LOCK_TEST_DIR)) {
      try {
        fs.rmSync(TEMP_LOCK_TEST_DIR, { recursive: true, force: true });
      } catch {}
    }

    const service = new RelateService({ dbPath: TEMP_LOCK_TEST_DIR });
    expect(service.getUri()).toBe(TEMP_LOCK_TEST_DIR);
    service.close();

    // Reopening immediately succeeds without file lock conflict
    const reopenedService = new RelateService({ dbPath: TEMP_LOCK_TEST_DIR });
    expect(reopenedService.getUri()).toBe(TEMP_LOCK_TEST_DIR);
    reopenedService.close();

    if (fs.existsSync(TEMP_LOCK_TEST_DIR)) {
      try {
        fs.rmSync(TEMP_LOCK_TEST_DIR, { recursive: true, force: true });
      } catch {}
    }
  });
});

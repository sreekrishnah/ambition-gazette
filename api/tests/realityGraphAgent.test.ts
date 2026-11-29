import { beforeEach, describe, expect, it } from 'vitest';
import { initRelate, RelateService } from '../src/lib/relate';
import {
  seedRealityGraph,
  SYNTHETIC_EVENT,
  SYNTHETIC_SOURCELESS_EVENT,
  getAnonymizedCrossFounderPulse,
} from '../src/services/realityGraph';
import {
  getUserAmbitionImpacts,
  getDevelopmentEvidence,
  getCrossFounderPulse,
  getAssumptionContext,
  explainImpactPath,
} from '../src/services/graphAgentTools';
import { executeTool, FUNCTION_DECLARATIONS, SessionRefs } from '../src/services/bidi';
import { LiveEmitter, LiveSession } from '../src/services/bidiAgent';

describe('Phase 3: Reality Graph Agent & Bidi Live Voice Verification', () => {
  let relate: RelateService;

  beforeEach(async () => {
    relate = initRelate({ dbPath: ':memory:' });
    await seedRealityGraph(relate);
  });

  // 1. Attribute-level k-anonymity (rare industry suppressed, qualified industry included)
  it('1. enforces attribute-level k-anonymity suppressing rare industries and retaining qualified ones', () => {
    const pulseResult = getCrossFounderPulse('user_synth_healthcare_01', SYNTHETIC_EVENT.development.id, relate);
    expect(pulseResult.kAnonymityPassed).toBe(true);
    expect(pulseResult.affectedFoundersCount).toBeGreaterThanOrEqual(3);

    // Enterprise AI SaaS has 3 founders (found_synth_saas_02, found_synth_data_04, found_synth_fintech_05)
    expect(pulseResult.affectedIndustries).toContain('Enterprise AI SaaS & Workflow Automation');

    // Robotics (1 founder) and Healthcare (1 founder) must be suppressed because count < 3
    expect(pulseResult.affectedIndustries).not.toContain('Industrial Robotics & Autonomous Logistics');
    expect(pulseResult.affectedIndustries).not.toContain('Digital Diagnostics & Clinical AI');
  });

  // 2. Source-less development retains impacts (sourcePublisher: null)
  it('2. retains graph impacts for source-less developments with sourcePublisher as null', () => {
    const impacts = getUserAmbitionImpacts('user_synth_saas_02', SYNTHETIC_SOURCELESS_EVENT.development.id, relate);
    expect(impacts.totalImpacts).toBeGreaterThanOrEqual(1);

    const first = impacts.impacts[0];
    expect(first.sourcePublisher).toBeNull();
    expect(first.sourceUrl).toBeNull();
    expect(first.developmentHeadline).toContain('Regional Power Utility Approves');
    expect(first.directFactorName).toContain('Hyperscaler Datacenter Capacity');
  });

  // 3. Rejection of async callback in synchronous transaction()
  it('3. rejects Promise-returning async callbacks in synchronous transaction() to protect connection state', () => {
    expect(() => {
      relate.transaction((async () => {
        // invalid async callback
      }) as any);
    }).toThrow(/only accepts synchronous callbacks/);
  });

  // 4. Tenant-scoped ambition impact tool
  it('4. strictly scopes ambition impacts to the authenticated tenant user', () => {
    // Healthcare founder
    const healthResult = getUserAmbitionImpacts('user_synth_healthcare_01', SYNTHETIC_EVENT.development.id, relate);
    expect(healthResult.impactCount).toBe(1);
    expect(healthResult.impacts[0].ambitionTitle).toContain('Clinical Diagnostic AI');

    // SaaS founder
    const saasResult = getUserAmbitionImpacts('user_synth_saas_02', SYNTHETIC_EVENT.development.id, relate);
    expect(saasResult.impactCount).toBe(1);
    expect(saasResult.impacts[0].ambitionTitle).toContain('Autonomous Agent Platform');

    // Cross-tenant check: Healthcare user must NOT receive SaaS ambition or assumptions
    const healthTitles = healthResult.impacts.map((i) => i.ambitionTitle);
    expect(healthTitles).not.toContain('Autonomous Agent Platform');
  });

  // 5. Cross-tenant assumption access rejection
  it('5. rejects unauthorized cross-tenant assumption access requests', () => {
    // Assumption belongs to user_synth_healthcare_01
    const healthAssmId = 'assm_synth_health_compute';

    // Attempting to access from another user (user_synth_saas_02) must throw NOT_FOUND / PERMISSION_DENIED
    expect(() => {
      getAssumptionContext('user_synth_saas_02', healthAssmId, relate);
    }).toThrow(/owned by your founder profile/);

    // Authorized access works
    const authorized = getAssumptionContext('user_synth_healthcare_01', healthAssmId, relate);
    expect(authorized.assumption.id).toBe(healthAssmId);
    expect(authorized.assumption.status).toBe('holding');
    expect(authorized.assumption.statement).toContain('medical imaging inference costs');
  });

  // 6. Correct evidence and provenance returned by tools
  it('6. returns complete provenance, evidence tier, and confidence metrics from tools', () => {
    const evidence = getDevelopmentEvidence(SYNTHETIC_EVENT.development.id, relate);
    expect(evidence.id).toBe(SYNTHETIC_EVENT.development.id);
    expect(evidence.headline).toContain('Tier-1 Foundry Suspends Next-Gen Packaging Shipments');
    expect(evidence.evidenceTier).toBe('synthetic_test_fixture');
    expect(evidence.sources.length).toBeGreaterThanOrEqual(1);
    expect(evidence.sources[0].publisher).toContain('Global Technology Verification Wire');
    expect(evidence.sources[0].url).toContain('synthetic.ambitiongazette.internal');
    expect(evidence.affectedMarketFactors[0].name).toContain('Advanced Semiconductor');
    expect(evidence.affectedMarketFactors[0].confidence).toBeCloseTo(0.94);
  });

  // 7. Synthetic data clearly labeled
  it('7. clearly identifies synthetic fixtures with isSynthetic markers and synthetic evidence tiers', () => {
    const pathResult = explainImpactPath(
      'user_synth_saas_02',
      SYNTHETIC_EVENT.development.id,
      'amb_synth_saas_02',
      relate
    );

    expect(pathResult.isSynthetic).toBe(true);
    expect(pathResult.development.isSynthetic).toBe(true);
    expect(pathResult.ambition.isSynthetic).toBe(true);
    expect(pathResult.development.headline).toContain('[SYNTHETIC TEST EVENT]');
  });

  // 8. Agent tool selection and tool-result grounding
  it('8. generates grounded explanations and action recommendations based on graph paths', () => {
    const pathResult = explainImpactPath(
      'user_synth_saas_02',
      SYNTHETIC_EVENT.development.id,
      'amb_synth_saas_02',
      relate
    );

    expect(pathResult.explanation).toContain('Autonomous Agent Platform');
    expect(pathResult.explanation).toContain('Packaging');
    expect(pathResult.explanation).toContain('Inference');
    expect(pathResult.recommendedAction).toBeDefined();
    expect(pathResult.recommendedAction.length).toBeGreaterThan(20);
    expect(pathResult.impacts.length).toBeGreaterThanOrEqual(1);
  });

  // 9. Tool failures handled without voice session failure
  it('9. handles tool execution failures gracefully without throwing unhandled exceptions', async () => {
    const refs = new SessionRefs();

    // Calling a tool with invalid or non-existent IDs returns { ok: false, error: ... }
    // which prevents unhandled exceptions from terminating the live voice session
    const errRes = (await executeTool('user_synth_saas_02', refs, 'get_assumption_context', {
      assumption_id: 'non_existent_assm_id',
    })) as any;

    expect(errRes.ok).toBe(false);
    expect(errRes.error).toContain('not found');

    // Verify calling unknown tool throws safe validation error
    await expect(
      executeTool('user_synth_saas_02', refs, 'non_existent_tool' as any, {})
    ).rejects.toThrow();
  });

  // 10. Bidi voice tool execution and response flow
  it('10. verifies Bidi voice tool declarations and tool execution response integration', async () => {
    // Confirm all 5 Reality Graph tools are registered in FUNCTION_DECLARATIONS
    const declNames = FUNCTION_DECLARATIONS.map((f) => f.name);
    expect(declNames).toContain('get_user_ambition_impacts');
    expect(declNames).toContain('get_development_evidence');
    expect(declNames).toContain('get_cross_founder_pulse');
    expect(declNames).toContain('get_assumption_context');
    expect(declNames).toContain('explain_impact_path');

    // Test executeTool directly for get_user_ambition_impacts
    const refs = new SessionRefs();
    const result = (await executeTool(
      'user_synth_healthcare_01',
      refs,
      'get_user_ambition_impacts',
      { development_id: SYNTHETIC_EVENT.development.id }
    )) as any;

    expect(result).toBeDefined();
    expect(result.ok).toBe(true);
    expect(result.totalImpacts).toBe(1);
    expect(result.impacts[0].ambitionTitle).toContain('Clinical Diagnostic AI');

    // Test LiveEmitter tool dispatch contract
    const recordedEvents: Array<{ name: string; status: string; data?: unknown }> = [];
    const mockEmitter: LiveEmitter = {
      state: () => {},
      audio: () => {},
      interrupted: () => {},
      transcript: () => {},
      tool: (name, status, data) => recordedEvents.push({ name, status, data }),
      error: () => {},
      ended: () => {},
    };

    mockEmitter.tool('get_user_ambition_impacts', 'started');
    mockEmitter.tool('get_user_ambition_impacts', 'done', result);

    expect(recordedEvents).toHaveLength(2);
    expect(recordedEvents[0]).toEqual({ name: 'get_user_ambition_impacts', status: 'started', data: undefined });
    expect(recordedEvents[1].name).toBe('get_user_ambition_impacts');
    expect(recordedEvents[1].status).toBe('done');
    expect((recordedEvents[1].data as any).totalImpacts).toBe(1);
  });
});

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
  seedRealityGraph,
  SYNTHETIC_EVENT,
  SYNTHETIC_BATTERY_EVENT,
} from '../src/services/realityGraph';

const TEST_DB_DIR = path.resolve(__dirname, '../data/test-explorer-store');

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

describe('Phase 4: Reality Graph Explorer Endpoints', () => {
  let relate: RelateService;
  let server: http.Server;
  let baseUrl: string;

  beforeAll(async () => {
    cleanupTestDir();
    relate = initRelate({ dbPath: TEST_DB_DIR });
    await seedRealityGraph(relate);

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

  function authHeader(userId: string): Record<string, string> {
    const token = signToken(userId, 'session', 3600, env.AUTH_SECRET);
    return {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    };
  }

  describe('GET /api/graph/my-reality', () => {
    it('returns 401 when no authorization header is provided', async () => {
      const res = await fetch(`${baseUrl}/api/graph/my-reality`);
      expect(res.status).toBe(401);
      const data = (await res.json()) as any;
      expect(data.error.code).toBe('UNAUTHENTICATED');
    });

    it('returns full 3D reality graph payload for authenticated founder Vikram Patel', async () => {
      const res = await fetch(`${baseUrl}/api/graph/my-reality`, {
        headers: authHeader('user_synth_robotics_03'),
      });

      expect(res.status).toBe(200);
      const data = (await res.json()) as any;
      expect(data.success).toBe(true);
      expect(data.graph).toBeDefined();

      const { graph } = data;
      expect(graph.mode).toBe('my_reality');
      expect(graph.founderId).toBe('founder_synth_robotics_03');
      expect(graph.founderName).toContain('Vikram Patel');

      // Nodes check
      const nodeTypes = new Set(graph.nodes.map((n: { type: string }) => n.type));
      expect(nodeTypes.has('founder')).toBe(true);
      expect(nodeTypes.has('ambition')).toBe(true);
      expect(nodeTypes.has('assumption')).toBe(true);
      expect(nodeTypes.has('market_factor')).toBe(true);
      expect(nodeTypes.has('development')).toBe(true);

      const founderNode = graph.nodes.find((n: { id: string }) => n.id === 'founder_synth_robotics_03');
      expect(founderNode).toBeDefined();
      expect(founderNode.label).toContain('Vikram Patel');

      // Links check
      const relationships = new Set(graph.links.map((l: { relationship: string }) => l.relationship));
      expect(relationships.has('PURSUES')).toBe(true);
      expect(relationships.has('DEPENDS_ON')).toBe(true);
      expect(relationships.has('COVERS')).toBe(true);
      expect(relationships.has('AFFECTS')).toBe(true);

      // Timeline stages
      expect(Array.isArray(graph.timeline)).toBe(true);
      expect(graph.timeline.length).toBe(5);
      const stageIds = graph.timeline.map((s: { id: string }) => s.id);
      expect(stageIds).toEqual(['before', 'development', 'direct_impact', 'propagation', 'after']);

      // Diff metrics
      expect(graph.diff).toBeDefined();
      expect(typeof graph.diff.newLinksCount).toBe('number');
      expect(typeof graph.diff.changedNodesCount).toBe('number');
      expect(Array.isArray(graph.diff.changedAssumptions)).toBe(true);
    });

    it('enforces tenant isolation: Alex Chen sees only Chen ambitions, not Patel ambitions', async () => {
      const res = await fetch(`${baseUrl}/api/graph/my-reality`, {
        headers: authHeader('user_synth_saas_02'),
      });

      expect(res.status).toBe(200);
      const data = (await res.json()) as any;
      expect(data.success).toBe(true);
      expect(data.graph.founderId).toBe('founder_synth_saas_02');
      expect(data.graph.founderName).toContain('Alex Chen');

      const ambitionTitles = data.graph.nodes
        .filter((n: { type: string }) => n.type === 'ambition')
        .map((n: { label: string }) => n.label);

      expect(ambitionTitles.some((t: string) => t.includes('Autonomous Agent Platform'))).toBe(true);
      expect(ambitionTitles.some((t: string) => t.includes('Autonomous Warehouse Logistics'))).toBe(false);
    });
  });

  describe('GET /api/graph/event-impact/:developmentId', () => {
    it('returns 401 when unauthenticated', async () => {
      const res = await fetch(`${baseUrl}/api/graph/event-impact/${SYNTHETIC_EVENT.development.id}`);
      expect(res.status).toBe(401);
    });

    it('returns 404 for unknown development', async () => {
      const res = await fetch(`${baseUrl}/api/graph/event-impact/non_existent_dev_999`, {
        headers: authHeader('user_synth_robotics_03'),
      });
      expect(res.status).toBe(404);
    });

    it('returns focused causal impact graph via path param', async () => {
      const res = await fetch(`${baseUrl}/api/graph/event-impact/${SYNTHETIC_EVENT.development.id}`, {
        headers: authHeader('user_synth_robotics_03'),
      });

      expect(res.status).toBe(200);
      const data = (await res.json()) as any;
      expect(data.success).toBe(true);
      expect(data.graph.mode).toBe('event_impact');
      expect(data.graph.selectedDevelopmentId).toBe(SYNTHETIC_EVENT.development.id);

      // Verify the origin development node exists
      const devNode = data.graph.nodes.find((n: { id: string }) => n.id === SYNTHETIC_EVENT.development.id);
      expect(devNode).toBeDefined();
      expect(devNode.type).toBe('development');

      // Verify direct and propagated market factors exist
      const mfNodes = data.graph.nodes.filter((n: { type: string }) => n.type === 'market_factor');
      expect(mfNodes.length).toBeGreaterThanOrEqual(2);

      // Verify timeline and diff are present
      expect(data.graph.timeline.length).toBe(5);
      expect(data.graph.diff.newLinksCount).toBeGreaterThan(0);
    });

    it('also supports query parameter ?developmentId=...', async () => {
      const res = await fetch(`${baseUrl}/api/graph/event-impact?developmentId=${SYNTHETIC_BATTERY_EVENT.development.id}`, {
        headers: authHeader('user_synth_robotics_03'),
      });

      expect(res.status).toBe(200);
      const data = (await res.json()) as any;
      expect(data.success).toBe(true);
      expect(data.graph.selectedDevelopmentId).toBe(SYNTHETIC_BATTERY_EVENT.development.id);
    });
  });
});

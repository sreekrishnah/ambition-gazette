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
import { closeRelate, initRelate } from '../src/lib/relate';
import { signToken } from '../src/lib/tokens';
import { env } from '../src/config/env';
import graphRouter from '../src/routes/graph';
import { errorHandler, notFound } from '../src/http/middleware';
import { seedRealityGraph } from '../src/services/realityGraph';
import {
  EMPTY_FILTERS, buildViewGraph, computeVisibility, connectedNodes, descendants, mapAssumptionStatus,
  mapCommitmentStatus, stageFocus, type ApiCommitment, type ApiGraph,
} from '../../app/src/lib/graph/model';

const DB = path.resolve(__dirname, '../data/test-explorer-model-store');
const DEV = 'dev_synth_foundry_packaging_halt';
const USER = 'user_synth_robotics_03';

describe('Reality Graph Explorer view-model (real Relate-backed payloads)', () => {
  let server: http.Server;
  let base: string;
  let api: ApiGraph;
  let myReality: ApiGraph;

  const get = async (p: string, user?: string) => {
    const headers: Record<string, string> = {};
    if (user) headers.Authorization = `Bearer ${signToken(user, 'session', 3600, env.AUTH_SECRET)}`;
    return fetch(`${base}${p}`, { headers });
  };

  beforeAll(async () => {
    closeRelate();
    if (fs.existsSync(DB)) fs.rmSync(DB, { recursive: true, force: true });
    const relate = initRelate({ dbPath: DB });
    await seedRealityGraph(relate);
    const app = express();
    app.use('/api/graph', graphRouter);
    app.use(notFound);
    app.use(errorHandler);
    await new Promise<void>((r) => { server = app.listen(0, '127.0.0.1', () => { base = `http://127.0.0.1:${(server.address() as { port: number }).port}`; r(); }); });
    api = ((await (await get(`/api/graph/event-impact/${DEV}`, USER)).json()) as { graph: ApiGraph }).graph;
    myReality = ((await (await get('/api/graph/my-reality', USER)).json()) as { graph: ApiGraph }).graph;
  });
  afterAll(async () => {
    await new Promise<void>((r) => server.close(() => r()));
    closeRelate();
    try { fs.rmSync(DB, { recursive: true, force: true }); } catch { /* windows lock */ }
  });

  const commitment = (over: Partial<ApiCommitment> = {}): ApiCommitment => ({
    id: 'c1', ambitionId: 'x', ambitionTitle: '', assumptionId: null, developmentId: DEV, title: 'Identify 2 alternative packaging suppliers',
    expectedOutcome: null, rationale: null, status: 'proposed', priority: 'high', reviewAt: null, ...over,
  });

  it('requires authentication (tenant isolation entry point)', async () => {
    expect((await get(`/api/graph/event-impact/${DEV}`)).status).toBe(401);
  });

  it('event-impact payload carries only the authenticated founder and real relationships', () => {
    expect((api as unknown as { founderId: string }).founderId).toBe('founder_synth_robotics_03');
    const rels = new Set(api.links.map((l) => l.relationship));
    for (const r of rels) expect(['AFFECTS', 'PROPAGATES_TO', 'COVERS', 'DEPENDS_ON', 'CITED_BY', 'PART_OF']).toContain(r);
    expect(rels.has('CITED_BY')).toBe(true);
    expect(rels.has('PART_OF')).toBe(true);
    // no hard-coded confidence labels in the payload
    expect(JSON.stringify(api.timeline)).not.toContain('94%');
  });

  it('maps nodes to categories, levels and semantic statuses', () => {
    const g = buildViewGraph(api);
    const by = (c: string) => g.nodes.filter((n) => n.category === c);
    expect(by('world_event')).toHaveLength(1);
    expect(by('world_event')[0].level).toBe(1);
    expect(by('market_factor').map((n) => n.level).sort()).toEqual([2, 3]);
    expect(by('assumption')[0].level).toBe(4);
    expect(by('assumption')[0].status).toBe('challenged');
    expect(by('ambition')[0].level).toBe(5);
    expect(by('ambition')[0].status).toBe('at_risk');
    expect(by('source').length).toBe(1);
    expect(by('story').length).toBe(1);
  });

  it('keeps relationship direction and explains every edge', () => {
    const g = buildViewGraph(api);
    const byId = new Map(g.nodes.map((n) => [n.id, n]));
    for (const l of g.links) {
      expect(l.explanation.length).toBeGreaterThan(10);
      expect(byId.has(l.source) && byId.has(l.target)).toBe(true);
    }
    const aff = g.links.find((l) => l.relationship === 'AFFECTS')!;
    expect(byId.get(aff.source)!.category).toBe('world_event');
    expect(byId.get(aff.target)!.category).toBe('market_factor');
    const prop = g.links.find((l) => l.relationship === 'PROPAGATES_TO')!;
    expect(prop.weight).toBeTypeOf('number');
  });

  it('never invents edges: link set equals API links when there are no commitments', () => {
    const g = buildViewGraph(api);
    expect(g.links.map((l) => l.id).sort()).toEqual(api.links.map((l) => l.id).sort());
    expect(g.links.every((l) => l.origin === 'relate')).toBe(true);
  });

  it('links Action Center commitments to their ambition and flags the recommended action', () => {
    const amb = api.nodes.find((n) => n.type === 'ambition')!;
    const g = buildViewGraph(api, [commitment({ ambitionId: amb.id }), commitment({ id: 'c2', ambitionId: amb.id, status: 'dismissed', title: 'x' })]);
    const actions = g.nodes.filter((n) => n.category === 'action');
    expect(actions).toHaveLength(1);
    expect(actions[0].level).toBe(6);
    expect(g.recommended?.commitmentId).toBe('c1');
    const l = g.links.find((x) => x.target === actions[0].id)!;
    expect(l.origin).toBe('action_center');
    expect(l.source).toBe(amb.id);
    expect(g.stages.at(-1)!.id).toBe('actions');
    expect(g.stages.at(-1)!.nodeIds).toContain(actions[0].id);
  });

  it('ignores commitments that belong to no ambition in the graph', () => {
    const g = buildViewGraph(api, [commitment({ ambitionId: 'someone-elses-ambition', ambitionTitle: 'Other' })]);
    expect(g.nodes.some((n) => n.category === 'action')).toBe(false);
    expect(g.recommended).toBeNull();
  });

  it('maps statuses', () => {
    expect(mapAssumptionStatus('challenged')).toBe('challenged');
    expect(mapAssumptionStatus('holding')).toBe('holding');
    expect(mapAssumptionStatus(undefined)).toBe('uncertain');
    expect(mapCommitmentStatus('completed')).toBe('completed');
    expect(mapCommitmentStatus('blocked')).toBe('blocked');
    expect(mapCommitmentStatus('proposed')).toBe('recommended');
    expect(mapCommitmentStatus('in_progress')).toBe('in_progress');
  });

  it('propagation stages follow the real traversal and reveal nodes cumulatively', () => {
    const g = buildViewGraph(api);
    expect(g.stages.length).toBeGreaterThanOrEqual(5);
    const first = stageFocus(g, 0);
    expect(first.newNodeIds).toContain(g.developmentId);
    let prev = 0;
    g.stages.forEach((_, i) => {
      const v = computeVisibility(g, { stageIndex: i, filters: EMPTY_FILTERS(), collapsed: new Set() });
      expect(v.nodes.size).toBeGreaterThanOrEqual(prev);
      prev = v.nodes.size;
    });
    const last = computeVisibility(g, { stageIndex: g.stages.length - 1, filters: EMPTY_FILTERS(), collapsed: new Set() });
    expect(last.nodes.size).toBe(g.nodes.length);
  });

  it('filters by category, status and search; reports no matches', () => {
    const g = buildViewGraph(api);
    const base = { stageIndex: null, collapsed: new Set<string>() };
    const cat = computeVisibility(g, { ...base, filters: { ...EMPTY_FILTERS(), categories: new Set(['assumption' as const]) } });
    expect([...cat.nodes].every((id) => g.nodes.find((n) => n.id === id)!.category === 'assumption')).toBe(true);
    const st = computeVisibility(g, { ...base, filters: { ...EMPTY_FILTERS(), status: 'challenged' } });
    expect(st.nodes.size).toBe(1);
    const q = computeVisibility(g, { ...base, filters: { ...EMPTY_FILTERS(), query: 'packaging' } });
    expect(q.nodes.size).toBeGreaterThan(0);
    const none = computeVisibility(g, { ...base, filters: { ...EMPTY_FILTERS(), query: 'zzzz-nothing' } });
    expect(none.nodes.size).toBe(0);
  });

  it('selects connected nodes with direction and collapses a branch downstream only', () => {
    const g = buildViewGraph(api);
    const mf = g.nodes.find((n) => n.level === 2)!;
    const conns = connectedNodes(g, mf.id);
    expect(conns.some((c) => c.direction === 'in' && c.node.category === 'world_event')).toBe(true);
    expect(conns.some((c) => c.direction === 'out')).toBe(true);
    const down = descendants(g, mf.id);
    expect(down.has(g.developmentId!)).toBe(false);
    const hidden = computeVisibility(g, { stageIndex: null, filters: EMPTY_FILTERS(), collapsed: new Set([mf.id]) });
    for (const d of down) expect(hidden.nodes.has(d)).toBe(false);
    expect(hidden.nodes.has(mf.id)).toBe(true);
  });

  it('my-reality payload maps without fabricated edges and includes the founder', () => {
    const g = buildViewGraph(myReality);
    expect(g.nodes.some((n) => n.category === 'founder')).toBe(true);
    expect(g.links.map((l) => l.id).sort()).toEqual(myReality.links.map((l) => l.id).sort());
  });
});

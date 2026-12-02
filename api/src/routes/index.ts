import { Router } from 'express';
import { getRelate } from '../lib/relate';
import agentRouter from './agent';
import ambitionRouter from './ambition';
import authRouter from './auth';
import dashboardRouter from './dashboard';
import feedbackRouter from './feedback';
import memoryRouter from './memory';
import pipelineRouter from './pipeline';
import planRouter from './plan';
import storyRouter from './story';
import graphRouter from './graph';
import commitmentsRouter from './commitments';
import mailRouter from './mail';

const router = Router();

router.get('/health', async (_req, res) => {
  let graphHealth;
  try {
    graphHealth = await getRelate().healthCheck();
  } catch (err) {
    graphHealth = { ok: false, status: 'unhealthy', error: (err as Error).message };
  }
  res.json({
    status: graphHealth.ok ? 'ok' : 'degraded',
    timestamp: new Date().toISOString(),
    service: 'ambition-gazette-api',
    graph: graphHealth,
  });
});

router.use('/auth', authRouter);
router.use('/dashboard', dashboardRouter);
router.use('/ambition', ambitionRouter);
router.use('/memory', memoryRouter);
router.use('/story', storyRouter);
router.use('/feedback', feedbackRouter);
router.use('/pipeline', pipelineRouter);
router.use('/plan', planRouter);
router.use('/agent', agentRouter);
router.use('/graph', graphRouter);
router.use('/commitments', commitmentsRouter);
router.use('/mail', mailRouter);

export default router;

import cors from 'cors';
import express from 'express';
import { createServer } from 'http';
import net from 'net';
import { Server } from 'socket.io';
import registerLiveSocket from './bidi-socket';
import { env } from './config/env';
import { errorHandler, notFound } from './http/middleware';
import { endAllSessions } from './services/bidiAgent';
import { checkConfiguredModels } from './lib/gemini';
import { createLogger } from './lib/logger';
import apiRouter from './routes';
import { runDailyBatch } from './services/batch';
import { isCatchUpWindow, isScheduledMinute } from './services/schedule';
import { failOrphanedJobs } from './services/pipeline';
import { initRelate, closeRelate } from './lib/relate';
import { flushBacking } from './services/backing';
import { bootstrapGraph } from './services/graphEmbed';
import { startCommitmentMaintenance } from './services/commitmentMaintenance';

const log = createLogger('server');

// Node abandons an address after 250 ms by default. On networks where one IP family is broken and the other slow
// (seen: IPv4 to Google times out, IPv6 takes 1 to 13 s) that made Gemini live fail every time. Waiting longer
// before falling back to the next address has no cost on a healthy network.
net.setDefaultAutoSelectFamilyAttemptTimeout(5000);

const app = express();
const httpServer = createServer(app);

const allowedOrigins = [env.FRONTEND_URL, ...(env.NODE_ENV === 'production' ? [] : ['http://localhost:3000', 'http://127.0.0.1:3000'])];

app.disable('x-powered-by');
app.use(cors({ origin: allowedOrigins, credentials: true }));
app.use(express.json({ limit: '100kb' }));
app.use('/api', apiRouter);
app.use(notFound);
app.use(errorHandler);

const io = new Server(httpServer, {
  cors: { origin: allowedOrigins, credentials: true },
  // One audio frame is a few KB; this caps abusive payloads.
  maxHttpBufferSize: 256 * 1024,
  // A busy or throttled browser tab can be slow to answer a ping; the 20 s default ended calls mid-briefing ("ping timeout").
  pingInterval: 25_000,
  pingTimeout: 60_000,
});
registerLiveSocket(io);

// Daily batch at 06:00 India time. The batch_runs unique slot makes duplicate triggers harmless, so the check
// runs several times a minute and cannot miss the minute.
const batchTimer = setInterval(() => {
  if (isScheduledMinute()) {
    log.info('starting scheduled batch');
    void runDailyBatch();
  }
}, 20 * 1000);
const commitmentTimer = startCommitmentMaintenance();

httpServer.listen(env.PORT, () => {
  log.info('api listening', { port: env.PORT, frontend: env.FRONTEND_URL, liveModel: env.GEMINI_LIVE_MODEL });
  try {
    const relate = initRelate({ dbPath: env.RELATE_DATABASE_PATH });
    log.info('reality graph initialized', { uri: relate.getUri(), isMemory: relate.isMemory() });
    // An empty store (new deployment, or a deleted one) has no sample events and no vectors, so the explorer would 404.
    void bootstrapGraph(relate)
      .then((r) => log.info('reality graph ready', r))
      .catch((err) => log.error('reality graph bootstrap failed', { err: (err as Error).message }));
  } catch (err) {
    log.error('reality graph initialization failed', { err: (err as Error).message });
  }
  // Swept repeatedly, not only at boot: a run killed just before a restart still has a fresh heartbeat at boot time.
  const sweep = () => failOrphanedJobs().catch((err) => log.error('orphan cleanup failed', { err }));
  void sweep();
  setInterval(sweep, 60_000).unref();
  // A server that was down at 06:00 still runs the day's batch once it is back, if the slot is not already taken.
  if (isCatchUpWindow()) void runDailyBatch();
  void checkConfiguredModels();
});

async function shutdown(signal: string): Promise<void> {
  log.info('shutting down', { signal });
  clearInterval(batchTimer);
  clearInterval(commitmentTimer);
  // A redeploy on an ephemeral disk wipes the graph: hand every queued change to Supabase first, so the restore from it loses nothing.
  await flushBacking().catch((err) => log.error('final backing flush failed', { err }));
  closeRelate();
  await endAllSessions('server_shutdown');
  io.close();
  httpServer.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

export default app;

import { runPatiently } from '../lib/gemini';
import { listActiveAmbitions } from './ambitions';
import { AppError, errors } from '../lib/errors';
import { istDay } from '../domain/periods';
import { searchFeeds } from '../lib/feeds';
import { searchGdelt } from '../lib/gdelt';
import { withFullText } from '../lib/fulltext';
import { NewsArticle } from '../lib/news';
import { createLogger } from '../lib/logger';
import { supabase, unwrap, unwrapMaybe, unwrapVoid } from '../lib/supabase';
import { buildBriefing } from './briefing';
import { refreshHistory } from './evolution';
import { IngestStats, emptyStats, ingestArticles } from './ingest';
import { archiveExpiredMemory } from './memory';
import { generateBriefingScript } from './script';

const log = createLogger('pipeline');

const LOOKBACK_DAYS = 7;
const QUERIES_PER_AMBITION = 5;
const MAX_QUERIES = 8;
// A run may take as long as it needs (model rate limits can add minutes). It is judged by whether it is still
// alive: it writes a heartbeat while working, and one that has gone quiet this long is treated as dead.
// The heartbeat ticks every 30 s even while a step waits out a rate limit, so four missed beats mean the run is gone
// (a restart or deploy). Waiting longer leaves people staring at a dead "collecting" screen and blocks a retry.
const STALE_HEARTBEAT_MS = 2 * 60 * 1000;
const HEARTBEAT_INTERVAL_MS = 30 * 1000;
const RUNS_PER_DAY = 2;

export type ProgressReporter = (message: string) => void;

export interface JobStatus {
  id: string;
  status: 'PROCESSING' | 'COMPLETED' | 'FAILED';
  startedAt: string | null;
  completedAt: string | null;
  error: string | null;
  progress: string | null;
  stats: Record<string, unknown> | null;
}

interface JobRow {
  id: string;
  status: JobStatus['status'];
  started_at: string | null;
  completed_at: string | null;
  error: string | null;
  progress: string | null;
  heartbeat_at: string | null;
  stats: Record<string, unknown> | null;
}

// A run that stopped heartbeating (the server restarted mid-run, for instance) is reported as failed, so the UI never waits on it.
function effectiveStatus(row: JobRow): JobStatus['status'] {
  if (row.status !== 'PROCESSING') return row.status;
  const lastSeen = new Date(row.heartbeat_at ?? row.started_at ?? 0).getTime();
  return Date.now() - lastSeen > STALE_HEARTBEAT_MS ? 'FAILED' : 'PROCESSING';
}

const toStatus = (row: JobRow): JobStatus => ({
  id: row.id,
  status: effectiveStatus(row),
  startedAt: row.started_at,
  completedAt: row.completed_at,
  error: row.error ?? (effectiveStatus(row) === 'FAILED' && row.status === 'PROCESSING' ? 'The refresh stopped unexpectedly. Please try again.' : null),
  progress: row.progress,
  stats: row.stats,
});

export async function getLatestJob(userId: string): Promise<JobStatus | null> {
  const row = unwrapMaybe(
    'jobs.latest',
    await supabase
      .from('fetch_jobs')
      .select('id, status, started_at, completed_at, error, progress, heartbeat_at, stats')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle<JobRow>(),
  );
  return row ? toStatus(row) : null;
}

export async function searchConcepts(userId: string): Promise<string[]> {
  const ids = (await listActiveAmbitions(userId)).map((a) => a.id);
  const rows = ids.length
    ? unwrap('ambition_context.load', await supabase.from('ambition_context').select('ambition_id, search_concepts').in('ambition_id', ids).returns<Array<{ ambition_id: string; search_concepts: string[] | null }>>())
    : [];
  const queries: string[] = [];
  for (const ambition of rows) {
    const concepts = ambition.search_concepts ?? [];
    queries.push(...concepts.slice(0, QUERIES_PER_AMBITION));
  }
  return [...new Set(queries.map((q) => q.trim()).filter(Boolean))].slice(0, MAX_QUERIES);
}

/**
 * Articles for the queries, with no search API: matching items from the feeds and official sources, then the real text of each page.
 * A page that cannot be read keeps its feed description. Throws only when every feed failed (see searchFeeds).
 */
export async function collectNews(queries: string[], report: ProgressReporter): Promise<{ articles: NewsArticle[]; errors: string[] }> {
  report('Reading feeds and official sources');
  const feeds = await searchFeeds(queries, LOOKBACK_DAYS);
  // GDELT widens the net beyond our feeds; one failing query never fails the run.
  const gdelt = await searchGdelt(queries, new Date(Date.now() - LOOKBACK_DAYS * 86_400_000), new Date());
  const seen = new Set(feeds.articles.map((a) => a.url));
  const found = { articles: [...feeds.articles, ...gdelt.articles.filter((a) => !seen.has(a.url))], errors: [...feeds.errors, ...gdelt.errors] };
  report(`Reading ${found.articles.length} article${found.articles.length === 1 ? '' : 's'}`);
  const enriched = await withFullText(found.articles);
  log.info('articles read', { found: found.articles.length, read: enriched.read, failed: enriched.failed });
  return { articles: enriched.articles, errors: found.errors };
}

export interface RunResult {
  stats: IngestStats;
  sourceErrors: string[];
  briefing: Awaited<ReturnType<typeof buildBriefing>> | null;
  scripts: number;
  /** Users whose briefing was built; the others failed and keep yesterday's. */
  usersDone: string[];
}

/**
 * Fetches news for the given users' ambitions, ingests it once for everyone, then for each user maps the events
 * to their ambitions, adds the unavoidable world events, and writes the spoken script. It waits out model rate
 * limits rather than giving up, so it can take several minutes. Ambitions without search concepts are skipped
 * rather than guessed at.
 */
export function runPipeline(userIds: string[], report: ProgressReporter = () => undefined): Promise<RunResult> {
  return runPatiently(async () => {
    const queries = new Set<string>();
    for (const userId of userIds) for (const q of await searchConcepts(userId)) queries.add(q);

    let stats = emptyStats();
    let sourceErrors: string[] = [];
    if (queries.size > 0) {
      const news = await collectNews([...queries], report);
      sourceErrors = news.errors;
      let lastReported = -1;
      stats = await ingestArticles(news.articles, (done, total) => {
        // Reported every few articles so the progress text changes without flooding the database.
        if (done - lastReported >= 3 || done === 0) {
          lastReported = done;
          report(`Reading and sorting articles (${done} of ${total})`);
        }
      });
    } else {
      log.warn('no search concepts for pipeline run', { users: userIds.length });
    }

    let briefing: RunResult['briefing'] = null;
    let scripts = 0;
    const usersDone: string[] = [];
    const failures: unknown[] = [];
    for (const userId of userIds) {
      try {
        briefing = await buildBriefing(userId, { onProgress: report });
      } catch (err) {
        // One user's failure must not take the other users' briefings down with it.
        log.error('briefing failed for a user', { userId, err });
        failures.push(err);
        continue;
      }
      usersDone.push(userId);
      report('Writing your spoken briefing script');
      try {
        if (await generateBriefingScript(userId)) scripts += 1;
      } catch (err) {
        // The briefing itself is already saved; the voice agent falls back to the stored briefing without a script.
        log.error('script generation failed', { userId, err });
      }
    }
    // A run where nobody got a briefing is a failure, not a quiet success.
    if (failures.length > 0 && usersDone.length === 0) throw failures[0];
    for (const userId of usersDone) {
      report('Updating how your ambitions have changed');
      try {
        await refreshHistory(userId);
      } catch (err) {
        // The history still shows each development; only its short summary is missing until the next run.
        log.error('ambition history refresh failed', { userId, err });
      }
    }
    await archiveExpiredMemory();
    return { stats, sourceErrors, briefing, scripts, usersDone };
  });
}

/**
 * Starts a pipeline run for one user in the background and returns the job id. The daily limit is
 * consumed atomically in the database.
 */
export async function startUserRun(userId: string): Promise<string> {
  const aliveSince = new Date(Date.now() - STALE_HEARTBEAT_MS).toISOString();
  const recent = unwrapMaybe(
    'jobs.running',
    await supabase
      .from('fetch_jobs')
      .select('id')
      .eq('user_id', userId)
      .eq('status', 'PROCESSING')
      .or(`heartbeat_at.gte.${aliveSince},and(heartbeat_at.is.null,started_at.gte.${aliveSince})`)
      .limit(1)
      .maybeSingle<{ id: string }>(),
  );
  if (recent) throw new AppError('ALREADY_RUNNING', 409, 'A refresh is already in progress.');

  const allowed = await supabase.rpc('consume_daily_run', { p_user_id: userId });
  if (allowed.error) throw errors.database('consume_daily_run', allowed.error.message);
  if (!allowed.data) throw new AppError('DAILY_LIMIT', 429, `Daily refresh limit reached (${RUNS_PER_DAY} per day, including the scheduled 6 am run).`);

  const now = new Date().toISOString();
  const job = unwrap(
    'jobs.create',
    await supabase
      .from('fetch_jobs')
      .insert({ user_id: userId, trigger: 'MANUAL', status: 'PROCESSING', started_at: now, heartbeat_at: now, progress: 'Starting' })
      .select('id')
      .single<{ id: string }>(),
  );

  void (async () => {
    let latest = 'Starting';
    const beat = async () => {
      const { error } = await supabase.from('fetch_jobs').update({ heartbeat_at: new Date().toISOString(), progress: latest }).eq('id', job.id);
      if (error) log.warn('job heartbeat failed', { jobId: job.id, err: error });
    };
    // The heartbeat also ticks while a single step is waiting out a model rate limit.
    const timer = setInterval(() => void beat(), HEARTBEAT_INTERVAL_MS);
    try {
      const result = await runPipeline([userId], (message) => {
        latest = message;
      });
      unwrapVoid(
        'jobs.complete',
        await supabase
          .from('fetch_jobs')
          .update({ status: 'COMPLETED', completed_at: new Date().toISOString(), progress: 'Done', stats: { ...result.stats, sourceErrors: result.sourceErrors, briefing: result.briefing, scripts: result.scripts } })
          .eq('id', job.id),
      );
    } catch (err) {
      const message = err instanceof AppError ? err.safeMessage : 'Refresh failed.';
      log.error('pipeline run failed', { userId, jobId: job.id, err });
      // Only the call that actually moves the run from PROCESSING to FAILED refunds it, so a run is never refunded twice.
      const { data: failed } = await supabase
        .from('fetch_jobs')
        .update({ status: 'FAILED', completed_at: new Date().toISOString(), error: message })
        .eq('id', job.id)
        .eq('status', 'PROCESSING')
        .select('user_id, started_at')
        .returns<FailedRun[]>();
      await refundAll(failed ?? []);
    } finally {
      clearInterval(timer);
    }
  })();

  return job.id;
}

interface FailedRun {
  user_id: string;
  started_at: string;
}

/**
 * Gives back one daily refresh for the day the run started. A run that died through no fault of the user (a restart,
 * a model outage) should not cost them one of their two refreshes. Compare-and-set on the count, so two refunds at
 * once cannot lose one or go below zero.
 */
export async function refundDailyRun(userId: string, startedAt: string): Promise<void> {
  const day = istDay(new Date(startedAt));
  for (let tries = 0; tries < 3; tries += 1) {
    const row = unwrapMaybe(
      'counter.read',
      await supabase.from('daily_pipeline_counter').select('run_count').eq('user_id', userId).eq('run_date', day).maybeSingle<{ run_count: number }>(),
    );
    if (!row || row.run_count <= 0) return;
    const { data } = await supabase
      .from('daily_pipeline_counter')
      .update({ run_count: row.run_count - 1 })
      .eq('user_id', userId)
      .eq('run_date', day)
      .eq('run_count', row.run_count)
      .select('user_id');
    if (data && data.length > 0) return;
  }
  log.warn('could not refund a daily refresh', { userId });
}

async function refundAll(runs: FailedRun[]): Promise<void> {
  for (const run of runs) await refundDailyRun(run.user_id, run.started_at).catch((err) => log.error('refund failed', { userId: run.user_id, err }));
}

// Marks runs that stopped heartbeating (for example after a server restart) so the UI never waits on a run that no longer exists.
export async function failOrphanedJobs(): Promise<void> {
  const cutoff = new Date(Date.now() - STALE_HEARTBEAT_MS).toISOString();
  const { data, error } = await supabase
    .from('fetch_jobs')
    .update({ status: 'FAILED', completed_at: new Date().toISOString(), error: 'Interrupted by a server restart.' })
    .eq('status', 'PROCESSING')
    .or(`heartbeat_at.lt.${cutoff},and(heartbeat_at.is.null,started_at.lt.${cutoff})`)
    .select('user_id, started_at')
    .returns<FailedRun[]>();
  if (error) log.error('failed to clean orphaned jobs', { err: error });
  else await refundAll(data ?? []);
}

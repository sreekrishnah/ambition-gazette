import { FOLLOW_UP_HOURS } from './actionLoop';
import { sendFollowUpEmails } from './emailAlerts';
import { flushOutbox } from './actionStore';
import { latestStoryDevelopment } from './commitments';
import { createLogger } from '../lib/logger';
import { supabase, unwrap, unwrapMaybe, unwrapVoid } from '../lib/supabase';

const log = createLogger('commitment-maintenance');

/**
 * Delivers durable in-app review notifications. Delivery means the notification
 * row is visible to the authenticated Action Center; no browser timer or push
 * provider is treated as the source of truth. The unique key makes retries and
 * concurrent server instances harmless.
 */
export async function deliverDueCommitmentNotifications(now = new Date()): Promise<number> {
  const slot = now.toISOString().slice(0, 16);
  const key = `review_notifications:${slot}`;
  const claim = await supabase.from('commitment_job_runs').insert({ job_key: key, job_type: 'review_notifications', status: 'started' }).select('id').maybeSingle<{ id: string }>();
  if (claim.error || !claim.data) return 0;
  try {
    const due = unwrap('commitment.notifications.due', await supabase.from('commitment_notifications').select('id, commitment_id, user_id').eq('status', 'pending').neq('kind', 'reassessment_ready').lte('scheduled_for', now.toISOString()).returns<Array<{ id: string; commitment_id: string; user_id: string }>>());
    if (due.length) unwrapVoid('commitment.notifications.deliver', await supabase.from('commitment_notifications').update({ status: 'delivered', delivered_at: now.toISOString(), attempt_count: 1 }).in('id', due.map((n) => n.id)));
    // Email first: the digest reads each action's review time, which the roll-over moves to tomorrow.
    await sendFollowUpEmails(due.map((n) => n.user_id), now).catch((err) => log.error('follow-up emails failed', { err }));
    await rollOverDailyFollowUps(due.map((n) => n.commitment_id), now);
    unwrapVoid('commitment.notifications.job.complete', await supabase.from('commitment_job_runs').update({ status: 'completed', completed_at: new Date().toISOString(), details: { delivered: due.length } }).eq('id', claim.data.id));
    return due.length;
  } catch (err) {
    await supabase.from('commitment_job_runs').update({ status: 'failed', completed_at: new Date().toISOString(), error: err instanceof Error ? err.message : 'Unknown error' }).eq('id', claim.data.id);
    throw err;
  }
}

/** Finds a later development in the same story and asks the user to reassess. It only leaves a pending
 * `reassessment_ready` notification; it never records a decision, closes, or rewrites the commitment. */
export async function queueEventReassessments(now = new Date()): Promise<number> {
  const slot = now.toISOString().slice(0, 13);
  const key = `event_reassessment:${slot}`;
  const claim = await supabase.from('commitment_job_runs').insert({ job_key: key, job_type: 'event_reassessment', status: 'started' }).select('id').maybeSingle<{ id: string }>();
  if (claim.error || !claim.data) return 0;
  try {
    const commitments = unwrap('commitment.reassess.scan', await supabase.from('action_commitments').select('id,user_id,development_id,created_at').not('development_id', 'is', null).in('status', ['accepted', 'scheduled', 'in_progress', 'blocked']).returns<Array<{ id: string; user_id: string; development_id: string; created_at: string }>>());
    const waiting = new Set(unwrap('commitment.reassess.waiting', await supabase.from('commitment_notifications').select('commitment_id').eq('kind', 'reassessment_ready').eq('status', 'pending').returns<Array<{ commitment_id: string }>>()).map((n) => n.commitment_id));
    let queued = 0;
    for (const commitment of commitments) {
      if (waiting.has(commitment.id)) continue;
      const latest = await latestStoryDevelopment(commitment.development_id, commitment.created_at);
      if (!latest) continue;
      const answered = unwrapMaybe('commitment.reassess.answered', await supabase.from('commitment_reassessments').select('id').eq('commitment_id', commitment.id).eq('development_id', latest.developmentId).maybeSingle<{ id: string }>());
      if (answered) continue;
      unwrapVoid('commitment.reassess.notify', await supabase.from('commitment_notifications').insert({ user_id: commitment.user_id, commitment_id: commitment.id, kind: 'reassessment_ready', scheduled_for: now.toISOString() }));
      queued += 1;
    }
    unwrapVoid('commitment.reassess.job.complete', await supabase.from('commitment_job_runs').update({ status: 'completed', completed_at: new Date().toISOString(), details: { queued } }).eq('id', claim.data.id));
    return queued;
  } catch (err) {
    await supabase.from('commitment_job_runs').update({ status: 'failed', completed_at: new Date().toISOString(), error: err instanceof Error ? err.message : 'Unknown error' }).eq('id', claim.data.id);
    throw err;
  }
}

export function startCommitmentMaintenance(): ReturnType<typeof setInterval> {
  const run = () => {
    void flushOutbox().catch((err) => log.error('action outbox flush failed', { err }));
    void deliverDueCommitmentNotifications().catch((err) => log.error('notification delivery failed', { err }));
    void queueEventReassessments().catch((err) => log.error('event reassessment scan failed', { err }));
  };
  run();
  return setInterval(run, 60_000);
}

const FOLLOW_UP_DAYS_MAX = 30;

/**
 * Daily follow-up: an action that is still open when its review comes due is reviewed again the next day, for at most
 * 30 days after it was created, so an abandoned action stops nagging. Finished and dismissed actions are left alone.
 * In-app only: the due list in the Action Center and the Evidence Ledger; this does not send email or push.
 */
export async function rollOverDailyFollowUps(commitmentIds: string[], now = new Date()): Promise<number> {
  const ids = [...new Set(commitmentIds)];
  if (!ids.length) return 0;
  const open = unwrap('commitment.followup.open', await supabase.from('action_commitments').select('id, user_id')
    .in('id', ids).in('status', ['accepted', 'scheduled', 'in_progress', 'blocked'])
    .gte('created_at', new Date(now.getTime() - FOLLOW_UP_DAYS_MAX * 86_400_000).toISOString())
    .returns<Array<{ id: string; user_id: string }>>());
  const next = new Date(now.getTime() + FOLLOW_UP_HOURS * 3_600_000).toISOString();
  for (const c of open) {
    unwrapVoid('commitment.followup.review_at', await supabase.from('action_commitments').update({ review_at: next }).eq('id', c.id));
    unwrapVoid('commitment.followup.schedule', await supabase.from('commitment_notifications')
      .upsert({ user_id: c.user_id, commitment_id: c.id, kind: 'review_due', scheduled_for: next }, { onConflict: 'commitment_id,kind,scheduled_for', ignoreDuplicates: true }));
  }
  return open.length;
}

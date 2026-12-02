import { createLogger } from '../lib/logger';
import { supabase, unwrap, unwrapVoid } from '../lib/supabase';
import { sendActionNeededEmails, sendAlertEmails } from './emailAlerts';
import { runPipeline } from './pipeline';
import { batchSlot, isReclaimable } from './schedule';

const log = createLogger('batch');

interface SlotRow {
  id: string;
  status: string;
  started_at: string | null;
}

/**
 * Claims the day's slot, or takes it over when the earlier run failed or died. Returns null when another run owns it.
 * The takeover is a compare-and-set on the row's status and start time, so only one of several triggers wins it.
 */
async function claimSlot(slot: Date): Promise<{ id: string; retry: boolean } | null> {
  const startedAt = new Date().toISOString();
  const fresh = await supabase
    .from('batch_runs')
    .insert({ scheduled_for: slot.toISOString(), status: 'STARTED', started_at: startedAt })
    .select('id')
    .single<{ id: string }>();
  if (fresh.data) return { id: fresh.data.id, retry: false };

  const existing = await supabase.from('batch_runs').select('id, status, started_at').eq('scheduled_for', slot.toISOString()).maybeSingle<SlotRow>();
  if (!existing.data || !isReclaimable(existing.data)) {
    log.info('batch slot already claimed or unavailable', { slot: slot.toISOString(), err: fresh.error ?? undefined });
    return null;
  }
  let takeover = supabase.from('batch_runs').update({ status: 'STARTED', started_at: startedAt, completed_at: null }).eq('id', existing.data.id).eq('status', existing.data.status);
  if (existing.data.started_at) takeover = takeover.eq('started_at', existing.data.started_at);
  const won = await takeover.select('id');
  if (won.error || !won.data || won.data.length === 0) return null;
  log.warn('retrying the day\'s batch after an earlier run failed or stalled', { slot: slot.toISOString(), previous: existing.data.status });
  return { id: existing.data.id, retry: true };
}

/** The most recent daily batch, so a briefing that stopped updating can say why instead of looking current. */
export async function latestBatch(): Promise<{ status: string; scheduledFor: string } | null> {
  const row = (await supabase.from('batch_runs').select('status, scheduled_for').order('scheduled_for', { ascending: false }).limit(1).maybeSingle<{ status: string; scheduled_for: string }>()).data;
  return row ? { status: row.status, scheduledFor: row.scheduled_for } : null;
}

/**
 * Scheduled run for every user with an active ambition. News is fetched once for all of them.
 * The unique scheduled_for slot prevents two instances from running the same day twice, and lets a failed or
 * dead run be retried by a later trigger the same day.
 */
export async function runDailyBatch(): Promise<void> {
  // One slot per India day, at 06:00 IST.
  const slot = batchSlot();

  const claim = await claimSlot(slot);
  if (!claim) return;

  try {
    const users = unwrap(
      'batch.users',
      await supabase.from('ambitions').select('user_id').eq('status', 'active').returns<Array<{ user_id: string }>>(),
    );
    const everyone = [...new Set(users.map((u) => u.user_id))];
    // The scheduled run counts as one of each user's two refreshes for the day; a user who has used both is skipped.
    // A retry does not charge again: the failure was ours, and charging twice would leave people without their manual refresh.
    const userIds: string[] = [];
    for (const userId of everyone) {
      if (claim.retry) {
        userIds.push(userId);
        continue;
      }
      const allowed = await supabase.rpc('consume_daily_run', { p_user_id: userId });
      if (allowed.data === true) userIds.push(userId);
      else log.info('scheduled run skipped, the daily refreshes are used', { userId });
    }
    let processed = userIds;
    if (userIds.length > 0) {
      processed = (await runPipeline(userIds)).usersDone;
      // Email only people whose briefing was rebuilt and who have something that needs attention; a failed email never fails the batch.
      await sendAlertEmails(processed).then((n) => log.info('alert emails sent', { count: n })).catch((err) => log.error('alert emails failed', { err }));

      await sendActionNeededEmails(processed).then((n) => log.info('action emails sent', { count: n })).catch((err) => log.error('action emails failed', { err }));
    }
    unwrapVoid(
      'batch.complete',
      await supabase
        .from('batch_runs')
        .update({ status: 'COMPLETED', completed_at: new Date().toISOString(), users_processed: processed.length, users_total: userIds.length })
        .eq('id', claim.id),
    );
    log.info('batch completed', { users: processed.length, of: userIds.length });
  } catch (err) {
    log.error('batch failed', { err });
    await supabase.from('batch_runs').update({ status: 'FAILED', completed_at: new Date().toISOString() }).eq('id', claim.id);
    // Kept apart from the status update so a database that has not had migration 014 yet still records the failure.
    const reason = err instanceof Error ? err.message : String(err);
    const stored = await supabase.from('batch_runs').update({ error: reason.slice(0, 500) }).eq('id', claim.id);
    if (stored.error) log.warn('batch error could not be stored', { err: stored.error });
  }
}
